#include "BuiltInIRPreparation.h"
#pragma once
#include "AIResourceCoordinator.h"
#include "LocalAssistant.h"
#include "StudioFinish.h"
#include "RealtimeTrackExecutor.h"
#include "RealtimeCallbackTrace.h"
#include "RealtimeDiagnosticsConfig.h"

#include <JuceHeader.h>
#include "TrackProcessor.h"
#include "BuiltInInstrumentPreview.h"
#include "BuiltInIRPreview.h"
#include "MediaPreviewPlayer.h"
#include "MessageThreadLifetime.h"
#include "RecordingOperationQueue.h"
#include "AudioRecorder.h"
#include "MIDIRecorder.h"
#include "PlaybackEngine.h"
#include "PluginManager.h"
#include "PluginWindowManager.h"
#include "MIDIManager.h"
#include "Metronome.h"
#include "PeakCache.h"
#include "AudioAnalyzer.h"
#include "TunerPitchTracker.h"
#include "ScriptEngine.h"
#include "ControlSurfaceManager.h"
#include "TimecodeSync.h"
#include "VideoReader.h"
#include "DDPExporter.h"
#include "TriggerEngine.h"
#include "SessionInterchange.h"
#include <optional>
#include "PolyPitchDetector.h"
#include "PolyResynthesizer.h"
#include "StemSeparator.h"
#include "AITrackEngine.h"
#include <vector>
#include <memory>
#include <functional>
// ... (skip lines) ...

class AudioEngine  : public juce::AudioIODeviceCallback,
                     public juce::AudioPlayHead,
                     public ControlSurfaceCallback,
                     public juce::Timer,
                     private juce::ChangeListener
{
    struct RealtimeTrackEntry;
    struct ActiveFXStage;

public:
    enum class DeviceStartup { openHardware, offline };
    explicit AudioEngine(DeviceStartup startup = DeviceStartup::openHardware);
    ~AudioEngine() override;
    void reportStageProcessorFaults(); // Control thread; only called after fault/reset generation changes.

    void audioDeviceIOCallbackWithContext (const float* const* inputChannelData,
                                           int numInputChannels,
                                           float* const* outputChannelData,
                                           int numOutputChannels,
                                           int numSamples,
                                           const juce::AudioIODeviceCallbackContext& context) override;

    void audioDeviceAboutToStart (juce::AudioIODevice* device) override;
    void audioDeviceStopped() override;
    void audioDeviceError (const juce::String& errorMessage) override;

    // Audio callback helpers (extracted for readability and testability)
    void updateMasterMetering (float* const* outputChannelData, int numOutputChannels, int numSamples);
    void updatePhaseCorrelation (const float* const* outputChannelData, int numOutputChannels, int numSamples);
    static void buildSidechainProcessingOrder (const std::vector<RealtimeTrackEntry>& rtTracks,
                                               int processedOrder[], int& orderCount, int maxTracks);
    void processMasterFXChain (const ActiveFXStage* rtMasterFX,
                               float* const* outputChannelData, int numOutputChannels,
                               int numSamples, bool useHybrid64Summing, double automationTimeSeconds = 0.0);
    void processMonitoringFXChain (const ActiveFXStage* rtMonitoringFX,
                                   float* const* outputChannelData, int numOutputChannels,
                                   int numSamples, bool hybrid64PostChainActive, double automationTimeSeconds = 0.0);
    void applyMasterGainPanMono (float* const* outputChannelData, int numOutputChannels,
                                 int numSamples, double currentTimeSeconds,
                                 bool hybrid64PostChainActive);

    juce::AudioDeviceManager& getDeviceManager() { return deviceManager; }
    // Control-thread diagnostics; -1 uses physical cores, zero forces serial.
    bool setRealtimeTrackWorkerCount(int workers);
    bool setRealtimeTrackWorkerSpinMicroseconds(int microseconds);
    bool setProbeTrackRecoveryGraceMicroseconds(int microseconds);
    bool setProbeNAMRackOversamplingFactor(const juce::String& trackId, int factor);
    juce::var getRealtimeTrackExecutionDiagnostics() const;
    // The live probe reads this after each device block without constructing
    // the full control-thread diagnostics object.
    uint64 getLastParallelFailureCallback() const noexcept
    {
        return parallelLastFailureCallback.load(std::memory_order_relaxed);
    }
    bool setProbeRecordingDirectory(const juce::File& directory);
    static juce::var runParallelTrackRegression();
    static juce::var runLowLatencyReview(bool traceDeadlineJobs = false, bool traceColdStart = false);
    static juce::var runMIDIRoutingReview();
   #if JUCE_DEBUG
    static bool runMIDIReconnectProbe(const juce::String& inputName, const juce::File& directory);
   #endif
    static juce::var runAudioDeviceReview(const juce::File& outputDirectory);

    // Messaging
    juce::String addTrack(const juce::String& explicitId = juce::String(),
                          const juce::String& initialType = juce::String());  // Returns track ID, optional explicit ID/type for restore
    bool removeTrack(const juce::String& trackId);
    bool reorderTrack(const juce::String& trackId, int newPosition);
    int getTrackIndex(const juce::String& trackId) const;  // For lookups

    // Metering
    juce::var getMeteringData();

    // Device Management
    juce::var getAudioDeviceSetup();
    juce::var queryAudioDeviceSetup(const juce::var& request);
    juce::var openAudioDeviceControlPanel();
    void setAudioDeviceSetup(
        const juce::String& type,
        const juce::String& input,
        const juce::String& output,
        double sampleRate,
        int bufferSize,
        std::function<void(bool, const juce::String&)> completion = {},
        bool useDefaultDevices = false);
    int getNAMRackOversamplingFactor() const noexcept;
    bool setNAMRackOversamplingFactor(int factor);
    juce::String getAudioMonitoringMode() const;
    bool setAudioMonitoringMode(const juce::String& mode);
    
    // Track control (Phase 1) - ID-based
    void setTrackRecordArm(const juce::String& trackId, bool armed);
    void setTrackRecordArmAsync(const juce::String& trackId, bool armed, std::function<void(bool)> completion);
    void setTrackInputMonitoringAsync(const juce::String& trackId, bool enabled, std::function<void(bool)> completion,
                                     std::optional<bool> autoOff = std::nullopt);
    void setTrackInputMonitoring(const juce::String& trackId, bool enabled);
    void setTrackInputChannels(const juce::String& trackId, int startChannel, int numChannels);
    bool setNAMTunerActive(const juce::String& trackId,
                           bool active,
                           const juce::String& subscriberId);
    
    // Volume/Pan/Mute/Solo (Phase 1) - ID-based
    void setTrackVolume(const juce::String& trackId, float volumeDB);
    bool setAssistedStrip(const juce::String& trackId, float low, float high, float compression);
    void setTrackPan(const juce::String& trackId, float pan);
    void setTrackMute(const juce::String& trackId, bool muted);
    void setTrackSolo(const juce::String& trackId, bool soloed);
    void setTrackSoloSafe(const juce::String& trackId, bool safe);
    
    // Transport control (Phase 2)
    void setTransportPlaying(bool playing);
    void setTransportRecordingAsync(bool recording, std::function<void(bool)> completion);
    void startPreparedRecordingAsync(std::function<void(bool)> completion,
                                     std::function<bool()> isCurrentRequest = {});
    void setTransportPositionAsync(double seconds, std::function<void(bool)> completion,
                                   std::function<bool()> isCurrentRequest = {});
    void whenRecordingFinalized(std::function<void()> completion);
    void setTransportRecording(bool recording);
    bool recordingRequiresAudioInput() const;
    bool trackRequiresAudioInput(const juce::String& trackId) const;
    void requestAudioInputAccess(std::function<void(bool)> completion);
    bool isTransportPlaying() const { return isPlaying; }
    bool isTransportRecording() const { return isRecordMode; }
    bool setProjectTransitionSuspended(bool suspended); // Control thread; drains callback/worker processing before graph replacement.
    bool finalizeInterruptedRecording(); // Message thread; never re-route an in-flight take.

    void setLoopMode(bool loop)
    {
        isLooping.store(loop, std::memory_order_release);
    }
    bool getLoopMode() const
    {
        return isLooping.load(std::memory_order_acquire);
    }
    double getTransportPosition() const
    {
        const auto rate = transportSampleRate.load(std::memory_order_acquire);
        return rate > 0.0
            ? static_cast<double>(
                currentSamplePosition.load(
                    std::memory_order_acquire))
                / rate
            : 0.0;
    }
    void setTransportPosition(double seconds);
    bool hasAnyActiveARA() const;
    void setTempo(double bpm);
    double getTempo() const { return tempo; }

    // Punch In/Out (Phase 3.1)
    void setPunchRange(double startTime, double endTime, bool enabled);
    juce::String configureRecordingCycle(bool enabled, double start, double end);
    bool getPunchEnabled() const { return punchEnabled.load(); }

    // Loop Recording (Phase 3.2) — rollover is handled by message-thread transport seeks

    // Record-Safe (Phase 3.3)
    void setTrackRecordSafe(const juce::String& trackId, bool safe);
    bool getTrackRecordSafe(const juce::String& trackId) const;

    // Metronome (Phase 3)
    void setMetronomeEnabled(bool enabled);
    void setMetronomeVolume(float volume);
    void setMetronomeAccentBeats(const std::vector<bool>& accents);
    bool isMetronomeEnabled() const;
    bool setMetronomePracticeEnabled(bool enabled);
    bool isMetronomePracticeEnabled() const { return metronome.isPracticeEnabled(); }
    bool controlPracticeTimer(const juce::String& action, double duration) {
        if ((action == "start" || action == "resume") && isTransportPlaying()) return false;
        return metronome.controlPracticeTimer(action, duration);
    }
    juce::var getPracticeTimer() const { return metronome.getPracticeTimer(); }
    void setTimeSignature(int numerator, int denominator);
    void getTimeSignature(int& numerator, int& denominator) const;

    // Render metronome clicks to a WAV file for a given time range
    juce::String renderMetronomeToFile(double startTime, double endTime);

    // Custom metronome sounds (Phase 9C)
    bool setMetronomeClickSound(const juce::String& filePath);
    bool setMetronomeAccentSound(const juce::String& filePath);
    void resetMetronomeSounds();
    juce::var getMetronomeSoundInfo(bool accent) const { return metronome.getSoundInfo(accent); }

    // Get clips that were completed in the last recording session
    std::vector<AudioRecorder::CompletedRecording> getLastCompletedClips();
    juce::var takeRecordingWriteFailures() { return audioRecorder.takeWriteFailures(); }
    void maintainRecordingPreviews() { audioRecorder.maintainRecordingPreviews(); }

    // Get MIDI clips that were completed in the last recording session
    std::vector<MIDIRecorder::CompletedMIDIRecording> getLastCompletedMIDIClips();
    juce::var getActiveRecordingMIDIPreviews(const juce::var& requests);

    // Called on the message thread when a peak cache file finishes generating.
    // Set by MainComponent to emit a JS "peaksReady" event.
    std::function<void(const juce::String& filePath)> onPeaksReady;
    
    // Access to PlaybackEngine (for pitch preview, etc.)
    PlaybackEngine& getPlaybackEngine() { return playbackEngine; }

    // Playback clip management - ID-based
    bool addPlaybackClip(const juce::String& trackId, const juce::String& filePath, double startTime, double duration,
                         double offset = 0.0, double volumeDB = 0.0, double fadeIn = 0.0, double fadeOut = 0.0,
                         const juce::String& clipId = juce::String(),
                         const juce::String& pitchCorrectionSourceFilePath = juce::String(),
                         double pitchCorrectionSourceOffset = -1.0, int fadeInCurve = 0, int fadeOutCurve = 0);
    /** Batch-add multiple clips from a JSON array. Each element: {trackId, filePath, startTime, duration, offset, volumeDB, fadeIn, fadeOut, clipId, pitchCorrectionSourceFilePath?, pitchCorrectionSourceOffset?}. */
    bool addPlaybackClipsBatch(const juce::String& clipsJSON);
    void removePlaybackClip(const juce::String& trackId, const juce::String& filePath);
    void removePlaybackClipById(const juce::String& trackId, const juce::String& clipId);
    void clearPlaybackClips();
    void clearTrackPlaybackClips(const juce::String& trackId);
    
    // FX Management (Phase 3) - ID-based
    juce::var scanForPlugins(bool forceRescan = false);
    bool setIsolatedPluginHosting(const juce::String& identifier, bool enabled) { return pluginManager.setIsolatedHosting(identifier, enabled); }
    juce::var getPluginScanConfiguration() const;
    bool addPluginScanPath(const juce::String& path);
    bool removePluginScanPath(const juce::String& path);
    bool retryBlacklistedPlugin(const juce::String& path);
    juce::var getAvailablePlugins();
    bool addTrackInputFX(const juce::String& trackId, const juce::String& pluginPath, bool openEditor = true);
    bool addTrackFX(const juce::String& trackId, const juce::String& pluginPath, bool openEditor = true);

    // Built-in Effects (Phase 4.3)
    bool addTrackBuiltInFX(const juce::String& trackId, const juce::String& effectName, bool isInputFX = false,
                           const juce::String& initialInstrumentPreset = {});
    bool addMasterBuiltInFX(const juce::String& effectName);
    juce::var getAvailableBuiltInFX();

    // JSFX (JSFX) Management
    bool addTrackJSFX(const juce::String& trackId, const juce::String& scriptPath, bool isInputFX = false);
    bool addMasterJSFX(const juce::String& scriptPath);
    juce::var getJSFXSliders(const juce::String& trackId, int fxIndex, bool isInputFX);
    bool setJSFXSlider(const juce::String& trackId, int fxIndex, bool isInputFX, int sliderIndex, double value);
    bool reloadJSFX(const juce::String& trackId, int fxIndex, bool isInputFX);
    juce::var getAvailableJSFX();
    
    // Built-in FX Preset System
    juce::var getBuiltInFXPresets(const juce::String& pluginName);
    juce::var eqPresetLibrary(const juce::String& action, const juce::var& request);
    bool saveBuiltInFXPreset(const juce::String& trackId, const juce::String& chainType, int fxIndex,
                             const juce::String& presetName, bool isFactory = false);
    bool loadBuiltInFXPreset(const juce::String& trackId, const juce::String& chainType, int fxIndex,
                             const juce::String& presetName,
                             const std::function<std::shared_ptr<void>()>& publicationLeaseFactory = {});
    juce::String getBuiltInFXPresetData(const juce::String& pluginName,
                                        const juce::String& presetName, bool factoryOnly = false);
    juce::var runStockContentRegression();
    bool saveBuiltInFXPresetData(const juce::String& pluginName,
                                 const juce::String& presetName,
                                 const juce::String& base64Data);
    bool copyBuiltInFXPreset(const juce::String& pluginName,
                             const juce::String& sourcePresetName,
                             const juce::String& targetPresetName);
    // Library-only copy: never recalls a preset or rewrites its source.
    bool copyNAMRackPresetWithInstrumentProfile(const juce::String& sourcePresetName,
                                                const juce::String& targetPresetName,
                                                int instrumentProfile);
    juce::var runNAMRackPresetProfileCopyRegression();
    bool deleteBuiltInFXPreset(const juce::String& pluginName, const juce::String& presetName);

    // Plugin Editor Windows (Phase 3) - ID-based
    void openPluginEditor(const juce::String& trackId, int fxIndex, bool isInputFX);
    void openInstrumentEditor(const juce::String& trackId);
    void closePluginEditor(const juce::String& trackId, int fxIndex, bool isInputFX);
    void closeAllPluginWindows();
    // Message-thread notification after successful removal, outside audio locks.
    // Index-addressed browser editors at/after this slot no longer have a valid target.
    std::function<void(const juce::String& trackId, const juce::String& chain, int firstIndex)>
        onFXSlotsRemoved;
    void setPluginWindowOwnerComponent(juce::Component* component);
    void setPluginWindowShortcutForwardCallback(PluginWindowManager::ShortcutForwardCallback callback);
    bool isPluginEditorVisible(const PluginWindowManager::PluginEditorTarget& target) const
    {
        return pluginWindowManager.isEditorVisible(target);
    }
    juce::var getOpenPluginEditors() const { return pluginWindowManager.getOpenEditors(); }
    bool managePluginEditor(const juce::String& id, bool close) { return pluginWindowManager.manageEditor(id, close); }
    
    // MIDI Device Management (Phase 2)
    juce::var getMIDIInputDevices();
    juce::var getMIDIOutputDevices();
    bool openMIDIDevice(const juce::String& deviceName);
    void closeMIDIDevice(const juce::String& deviceName);
    juce::var getOpenMIDIDevices();
    
    // Track Type Management (Phase 2) - ID-based
    void setTrackType(const juce::String& trackId, const juce::String& type); // 'audio', 'midi', 'instrument'
    void setTrackMIDIInput(const juce::String& trackId, const juce::String& deviceName, int channel);
    void setTrackMIDIClips(const juce::String& trackId, const juce::String& clipsJSON);
    std::shared_ptr<juce::AudioProcessor> snapshotDrumPatternInstrument(const juce::String&, int, const juce::String&);
    juce::var fxRackOperation(const juce::var&, const juce::String&, const juce::var&);
    int resolveBuiltInPluginRoute(const juce::String&, const juce::String&, int, const juce::String&);
    BuiltInInstrumentPreview instrumentPreview;
    BuiltInIRPreview irPreview;
    MediaPreviewPlayer mediaPreview;
    juce::var prepareIRAudition(const juce::var&, BuiltInIRPreview::Ticket, const std::function<bool()>&);
    bool sendBuiltInPreview(const juce::String&, const juce::String&, int, const juce::String&, int, bool,
                            int velocity = BuiltInInstrumentPreview::defaultVelocity, int hatPedal = 0,
                            int colour = 64, int depth = 0);
    bool sendMidiNote(const juce::String& trackId, int note, int velocity, bool isNoteOn);
    juce::var getTrackMIDINoteActivity(const juce::String& trackId, int maxAgeMs = 1200) const;
    bool panicMIDI();
    bool loadInstrument(const juce::String& trackId, const juce::String& vstPath);
    bool removeInstrument(const juce::String& trackId);
    bool setTrackSamplerSample(const juce::String& trackId, const juce::String& samplePath, int rootNote);
    bool clearTrackSamplerSample(const juce::String& trackId);
    juce::String getInstrumentState(const juce::String& trackId);
    bool setInstrumentState(const juce::String& trackId, const juce::String& base64State);
    void setProcessingPrecision(const juce::String& precisionMode);
    juce::String getProcessingPrecision() const;
    bool setTrackPluginPrecisionOverride(const juce::String& trackId, int fxIndex, bool isInputFX, const juce::String& mode);
    bool setInstrumentPrecisionOverride(const juce::String& trackId, const juce::String& mode);
    bool setMasterFXPrecisionOverride(int fxIndex, const juce::String& mode);
    bool setMonitoringFXPrecisionOverride(int fxIndex, const juce::String& mode);
    juce::var runReleaseGuardrails();
    juce::var runCompositionMIDIRegression(const juce::File&);
    juce::var runAutomatedRegressionSuite();
    juce::var runRenderExportRegression(const juce::File& outputDirectory, bool requireOffline = false);
    juce::var runProjectQualification(const juce::File& projectFile, const juce::File& frontendPayload,
                                      const juce::File& outputDirectory);
    juce::var runCleanGuitarPitchBendRegression();
    juce::var runNAMRackRegression();
    juce::var runNAMRackDIRegression(const juce::File& inputFile,
                                     const juce::File& outputDirectory,
                                     const juce::File& modelFile = juce::File());
    
    // Get loaded plugins info - ID-based
    juce::var getTrackInputFX(const juce::String& trackId);
    juce::var getTrackFX(const juce::String& trackId);
    juce::var getPluginParameters(const juce::String& trackId, int fxIndex, bool isInputFX);
    juce::var getFXStageState(const juce::String& chain);
    bool setFXStageState(const juce::String& chain, const juce::String& json);
    juce::var runFXStageAutomationRegression();
    juce::var runAutomationTrimRegression();
    juce::var runAutomationPreviewRegression();
    static juce::var runAutomationReview(const juce::File& outputDirectory);
    juce::String getAutomationValueText(const juce::String& trackId, const juce::String& param, float value);
    bool setPluginParameter(const juce::String& trackId, int fxIndex, bool isInputFX, int paramIndex, float value);
    juce::var getBuiltInPluginSchema(const juce::String& trackId, const juce::String& chainType, int fxIndex);
    juce::var eqMatch(const juce::String& action, const juce::var& request, const std::function<bool()>& keepRunning = {});
    juce::var eqDraftAudition(const juce::String& action, const juce::var& request, const std::function<bool()>& keepRunning = {});
    juce::var reverbResponse(const juce::var& request, const std::function<bool()>& keepRunning = {}, const std::function<void(int,double)>& progress = {});
    juce::var gainPhaseAlignment(const juce::String& action, const juce::var& request, const std::function<bool()>& keepRunning = {}, const std::function<void(int,double)>& progress = {});
    juce::var getBuiltInPluginMeters(const juce::String& trackId, const juce::String& chainType, int fxIndex, int analyzerSize = 0, int analyzerSource = 0);
    juce::var getNAMRackDiagnostics(const juce::String& trackId,
                                    const juce::String& chainType,
                                    int fxIndex);
    juce::var getBuiltInPluginState(const juce::String& trackId, const juce::String& chainType, int fxIndex);
    bool setBuiltInPluginParam(const juce::String& trackId, const juce::String& chainType, int fxIndex,
                               const juce::String& paramId, float value);
    bool setBuiltInPluginState(const juce::String& trackId, const juce::String& chainType, int fxIndex,
                               const juce::String& stateJSON,
                               const std::function<std::shared_ptr<void>()>& publicationLeaseFactory = {},
                               const std::shared_ptr<BuiltInIRPreparation>& irPreparation = {});
    bool removeTrackInputFX(const juce::String& trackId, int fxIndex);
    bool removeTrackFX(const juce::String& trackId, int fxIndex);
    void bypassTrackInputFX(const juce::String& trackId, int fxIndex, bool bypassed);
    void bypassTrackFX(const juce::String& trackId, int fxIndex, bool bypassed);
    bool reorderTrackInputFX(const juce::String& trackId, int fromIndex, int toIndex);
    bool reorderTrackFX(const juce::String& trackId, int fromIndex, int toIndex);
    
    // Master \u0026 Monitoring (Phase 4)
    bool addMasterFX(const juce::String& pluginPath);
    juce::var getMasterFX();
    bool removeMasterFX(int fxIndex);
    bool reorderMasterFX(int fromIndex, int toIndex);
    void openMasterFXEditor(int fxIndex);
    void bypassMasterFX(int fxIndex, bool bypassed);
    bool addMonitoringFX(const juce::String& pluginPath);
    juce::var getMonitoringFX();
    void removeMonitoringFX(int fxIndex);
    void openMonitoringFXEditor(int fxIndex);
    void bypassMonitoringFX(int fxIndex, bool bypassed);
    void setMasterVolume(float volume);
    void setMasterMute(bool muted) { masterMuted.store(muted, std::memory_order_release); }
    bool setAutomationTrimValue(const juce::String& trackId, float db, const juce::String& parameterId = "trim_volume");
    float getAutomationTrimValue(const juce::String& trackId) const;
    float getMasterVolume() const
    {
        return masterVolume.load(std::memory_order_relaxed);
    }
    void setMasterPan(float pan);
    bool setStudioFinish(const StudioFinishControl::Params& settings) noexcept { return finishControl.publish(settings); }
    float getMasterPan() const
    {
        return masterPan.load(std::memory_order_acquire);
    }
    void setMasterMono(bool mono) { masterMono.store(mono); }
    bool getMasterMono() const { return masterMono.load(); }

    // Metering (Phase 4)
    juce::var getMeterLevels(); // Returns array of track RMS levels
    juce::var getMIDIInputLevels(); // Returns raw MIDI input velocity/activity by track ID
    juce::var getMeterClipStates();
    float getMasterLevel() const; // Returns master output level
    bool getMasterClipLatched() const;
    void resetMeterClip(const juce::String& trackId);
    juce::var getAudioDebugSnapshot() const;
    // Compact atomics-only status for always-visible rack/tuner UI. The full
    // debug snapshot remains an explicit diagnostic operation.
    juce::var getRealtimeAudioTelemetry() const;
    // Explicit CLI diagnostics only. Reporter is the sole queue consumer;
    // ordinary UI/debug snapshots never drain or enable paired tracing.
    void setRealtimeCallbackTraceEnabled(bool enabled, bool threadCycles = false) noexcept
    {
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
        realtimeCallbackTrace.setEnabled(enabled, threadCycles);
#else
        juce::ignoreUnused(enabled, threadCycles);
#endif
    }
    std::size_t drainRealtimeCallbackTrace(RealtimeCallbackTraceEvent* destination, std::size_t maximum) noexcept
    {
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
        return realtimeCallbackTrace.drain(destination, maximum);
#else
        juce::ignoreUnused(destination, maximum);
        return 0;
#endif
    }
    RealtimeCallbackTraceStats getRealtimeCallbackTraceStats() const noexcept
    {
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
        return realtimeCallbackTrace.getStats();
#else
        return {};
#endif
    }
    
    // Plugin State Serialization (F2 - Project Save/Load)
    juce::String getPluginState(const juce::String& trackId, int fxIndex, bool isInputFX);
    bool setPluginState(
        const juce::String& trackId,
        int fxIndex,
        bool isInputFX,
        const juce::String& base64State,
        const std::function<std::shared_ptr<void>()>& publicationLeaseFactory = {});
    juce::String getMasterPluginState(int fxIndex);
    bool isMasterNAMRackPlugin(int fxIndex);
    bool setMasterPluginState(
        int fxIndex,
        const juce::String& base64State,
        const std::function<std::shared_ptr<void>()>& publicationLeaseFactory = {});
    
    // Waveform Visualization
    juce::var analyzeClipTempo(const juce::String& trackId, const juce::String& clipId,
                               double rangeStartSeconds = 0.0, double rangeDurationSeconds = -1.0,
                               const juce::var& source = {}, const std::atomic<bool>* cancelled = nullptr) const;
    juce::var getClipTempoPreviewData(const juce::String& trackId, const juce::String& clipId,
                                     double rangeStartSeconds, double durationSeconds, const juce::var& source = {}) const;
    juce::var getWaveformPeaks(const juce::String& filePath, int samplesPerPixel, int startSample, int numPixels,
                              juce::int64 sourceRangeStartSample = 0, juce::int64 sourceRangeEndSample = -1);
    double getAudioPeakAmplitude(const juce::String& filePath,
                                 double offsetSeconds,
                                 double durationSeconds) const;
    bool refreshWaveformPeaks(const juce::String& filePath);
    juce::var getRecordingPeaks(const juce::String& trackId,
                                int samplesPerPixel,
                                int numPixels,
                                juce::int64 startSample = 0);

    // Offline Render/Export
    struct OfflineFinishPreview;
    juce::String renderFinishWindow(const juce::var& request, const std::function<bool()>& keepRunning);
    bool renderProject(const juce::String& source, double startTime, double endTime,
                       const juce::String& filePath, const juce::String& format,
                       double renderSampleRate, int bitDepth, int numChannels,
                       bool normalize, bool addTail, double tailLengthMs,
                       bool includeMetronome = false,
                       const juce::StringArray& includedClipIds = {},
                       const std::function<bool()>& keepRunning = {},
                       const juce::var& metadata = {}, juce::int64 maximumOutputBytes = 0,
                       const std::function<bool()>& beginPublication = {});
    bool renderProject(const juce::String& source, double startTime, double endTime,
                       const juce::String& filePath, const juce::String& format, double renderSampleRate, int bitDepth, int numChannels,
                       bool normalize, bool addTail, double tailLengthMs, bool includeMetronome, const juce::StringArray& includedClipIds,
                       const std::function<bool()>& keepRunning, const juce::var& metadata, juce::int64 maximumOutputBytes,
                       const std::function<bool()>& beginPublication, const juce::var& expectedItems,
                       OfflineFinishPreview* preview = nullptr);
    bool encodeRenderQueueMaster(const juce::File& master, const juce::File& output,
                                 const juce::String& format, int bits, int ditherMode,
                                 const juce::var& metadata, const std::function<bool()>& keepRunning);
    juce::var capturePitchAuditionPlayback(const juce::String& trackId,
                                           const juce::String& clipId,
                                           double startTime,
                                           double duration,
                                           const juce::String& filePath,
                                           double sampleRate = 44100.0,
                                           bool offlineRenderMode = true);
    juce::var capturePitchBakedContext(const juce::String& sourceFile,
                                       double startSec,
                                       double durationSec,
                                       const juce::String& filePath);
    juce::var comparePitchDebugAudioFiles(const juce::String& referenceFile,
                                          const juce::String& candidateFile,
                                          double captureStartClipSec,
                                          double noteStartClipSec,
                                          double noteEndClipSec);

    // Render with dither/noise shaping (Phase 9E)
    bool renderProjectWithDither(const juce::String& source, double startTime, double endTime,
                                 const juce::String& filePath, const juce::String& format,
                                 double renderSampleRate, int bitDepth, int numChannels,
                                 bool normalize, bool addTail, double tailLengthMs,
                                 const juce::String& ditherType,
                                 bool includeMetronome = false,
                                 const juce::StringArray& includedClipIds = {},
                                 const juce::var& metadata = {},
                                 const std::function<bool()>& keepRunning = {},
                                 const std::function<bool()>& beginPublication = {});

    // Plugin Delay Compensation (PDC)
    void recalculatePDC();

    // Pan Law
    void setPanLaw(const juce::String& law);
    juce::String getPanLaw() const;

    // DC Offset per track
    void setTrackDCOffset(const juce::String& trackId, bool enabled);
    bool getTrackDCOffset(const juce::String& trackId) const;

    // Sidechain Routing (Phase 4.4)
    bool setSidechainSource(const juce::String& destTrackId, int pluginIndex, const juce::String& sourceTrackId);
    bool clearSidechainSource(const juce::String& destTrackId, int pluginIndex);
    juce::String getSidechainSource(const juce::String& destTrackId, int pluginIndex);

    // Send/Bus Routing (Phase 11)
    bool replaceTrackSends(const juce::String& sourceTrackId, const juce::var& configuration);
    int addTrackSend(const juce::String& sourceTrackId, const juce::String& destTrackId);
    bool setTrackSendSourceChannel(const juce::String& sourceTrackId, int sendIndex, int sourceChannel);
    void removeTrackSend(const juce::String& sourceTrackId, int sendIndex);
    void setTrackSendLevel(const juce::String& sourceTrackId, int sendIndex, float level);
    void setTrackSendPan(const juce::String& sourceTrackId, int sendIndex, float pan);
    void setTrackSendEnabled(const juce::String& sourceTrackId, int sendIndex, bool enabled);
    void setTrackSendPreFader(const juce::String& sourceTrackId, int sendIndex, bool preFader);
    void setTrackSendPhaseInvert(const juce::String& sourceTrackId, int sendIndex, bool invert);
    juce::var getTrackSends(const juce::String& trackId);

    // Track Routing Features
    void setTrackPhaseInvert(const juce::String& trackId, bool invert);
    bool getTrackPhaseInvert(const juce::String& trackId) const;
    void setTrackStereoWidth(const juce::String& trackId, float widthPercent);
    float getTrackStereoWidth(const juce::String& trackId) const;
    void setTrackMasterSendEnabled(const juce::String& trackId, bool enabled);
    bool getTrackMasterSendEnabled(const juce::String& trackId) const;
    void setTrackOutputChannels(const juce::String& trackId, int startChannel, int numChannels);
    void setTrackPlaybackOffset(const juce::String& trackId, double offsetMs);
    double getTrackPlaybackOffset(const juce::String& trackId) const;
    void setTrackChannelCount(const juce::String& trackId, int numChannels);
    int getTrackChannelCount(const juce::String& trackId) const;
    void setTrackMIDIOutput(const juce::String& trackId, const juce::String& deviceName);
    bool setTrackMIDIOutputMergeKeys(const juce::String& trackId,bool merge);
    juce::String getTrackMIDIOutput(const juce::String& trackId) const;
    juce::var getTrackRoutingInfo(const juce::String& trackId);

    // Lua Scripting (OpenStudioScript)
    juce::var runScript(const juce::String& scriptPath);
    juce::var runScriptCode(const juce::String& luaCode);
    juce::String getScriptDirectory();
    juce::var listScripts();

    // Timer callback for deferred Lua script execution
    void timerCallback() override;

    // Automation (Phase 1.1)
    // Set all automation points for a track parameter (bulk sync from frontend)
    void setAutomationPoints(const juce::String& trackId, const juce::String& parameterId,
                             const juce::String& pointsJSON);
    void replaceAutomationPointsInRange(const juce::String& trackId, const juce::String& parameterId,
                                        double startTimeSeconds, double endTimeSeconds,
                                        const juce::String& pointsJSON);
    // Set automation mode for a track parameter
    void setAutomationMode(const juce::String& trackId, const juce::String& parameterId,
                           const juce::String& modeStr);
    // Get automation mode
    juce::String getAutomationMode(const juce::String& trackId, const juce::String& parameterId);
    // Clear automation for a track parameter
    void clearAutomation(const juce::String& trackId, const juce::String& parameterId);
    bool setAutomationPreview(const juce::String& trackId, const juce::String& parameterId, float value, const juce::String& expectedMeaning = {}, int64_t expectedReferenceGeneration = -1);
    bool clearAutomationPreviews();
    juce::var punchAutomationPreviews(const juce::String& trackId, juce::uint64 expectedGeneration);
    bool setAutomationWriteHold(const juce::String& trackId, const juce::String& parameterId, float value, double startTime, const juce::String& meaning, int64_t referenceGeneration);
    bool clearAutomationWriteHold(const juce::String& trackId, const juce::String& parameterId);
    juce::uint64 takeAutomationPreviewCleared() { return automationPreviewCleared.exchange(0); }
    juce::uint64 getAutomationPreviewGeneration() const { return automationPreviewGeneration.load(); }
    juce::var getAutomationCurrentValue(const juce::String& trackId, const juce::String& parameterId);
    // Touch begin/end (for touch/latch recording modes)
    void beginTouchAutomation(const juce::String& trackId, const juce::String& parameterId);
    juce::var takePluginParameterEdits(bool finishing = false);
    juce::var builtInParameterEdit(const juce::String& trackId, const juce::String& chain,
                                  int index, const juce::String& param, const juce::String& phase,
                                  std::optional<float> appliedValue = std::nullopt);
    void endTouchAutomation(const juce::String& trackId, const juce::String& parameterId);

    // Tempo Map (Phase 1.2)
    // Set all tempo markers from frontend (JSON array of {time, tempo})
    void setTempoMarkers(const juce::String& markersJSON);
    // Get the effective BPM at a given time in seconds (step-wise lookup)
    double getTempoAtTime(double timeSeconds) const;
    // Clear all tempo markers (revert to single global tempo)
    void clearTempoMarkers();

    // Strip Silence (Phase 3.12)
    juce::var detectSilentRegions(const juce::String& filePath, double thresholdDb,
                                  double minSilenceMs, double minSoundMs,
                                  double preAttackMs, double postReleaseMs);

    // Freeze Track (Phase 3.13)
    juce::var freezeTrack(const juce::String& trackId);
    bool unfreezeTrack(const juce::String& trackId);
    bool setTrackFreezePlayback(const juce::String& trackId, bool postInsert);
    juce::var runFullTrackFreezeRegression(const juce::File& directory);

    // Audio Analysis (Phase 9)
    AudioAnalyzer& getAudioAnalyzer() { return audioAnalyzer; }

    // Control Surface Support (Phase 3.10)
    ControlSurfaceManager& getControlSurfaceManager() { return controlSurfaceManager; }

    // Timecode/Sync (Phase 3.9)
    TimecodeSyncManager& getTimecodeSyncManager() { return timecodeSyncManager; }

    // Video Integration (Phase 3.8)
    VideoReader& getVideoReader() { return videoReader; }

    // DDP Export (Phase 3.15)
    DDPExporter& getDDPExporter() { return ddpExporter; }

    // Clip Launch / Trigger (Phase 4.1)
    bool publishClipLauncher(std::shared_ptr<TriggerEngine::Grid>, const juce::String&, juce::String&);
    juce::var runClipLauncherRegression();
    juce::var advanceClipLauncherReview(const juce::File& output, int blocks);
    TriggerEngine& getTriggerEngine() { return triggerEngine; }

    // Session Interchange (Phase 3.14)
    SessionInterchange& getSessionInterchange() { return sessionInterchange; }

    // Clip Gain Envelope (Phase 18.10)
    void setClipGainEnvelope(const juce::String& trackId, const juce::String& clipId,
                             const juce::String& pointsJSON);

    // MIDI Learn (Phase 19.7)
    struct MIDILearnMapping
    {
        int ccNumber = -1;
        juce::String trackId;
        juce::String chainType { "track" };
        int pluginIndex = -1;
        int paramIndex = -1;
        juce::String builtInParamId;
    };
    void startMIDILearnForPlugin(const juce::String& trackId, int pluginIndex, int paramIndex, bool isInputFX = false);
    void startMIDILearnForBuiltIn(const juce::String& trackId, const juce::String& chainType,
                                  int fxIndex, const juce::String& paramId);
    void stopMIDILearnMode();
    void clearMIDILearnMapping(int ccNumber);
    juce::var getMIDILearnMappings();
    bool setMIDILearnMappings(const juce::var& mappings);

    // MIDI Import/Export (Phase 19.9)
    juce::var importMIDIFile(const juce::String& filePath);
    bool exportProjectMIDI(const juce::String& outputPath, const juce::var& midiTracks, double bpm = 120.0,
                           const juce::var& timingOptions = juce::var());
    bool exportMIDIFile(const juce::String& trackId, const juce::String& clipId,
                        const juce::String& eventsJSON, const juce::String& outputPath, double clipTempo);

    // Plugin Presets (Phase 19.14)
    bool isNAMRackPlugin(const juce::String& trackId, int fxIndex, bool isInputFX);
    juce::var getPluginPresets(const juce::String& trackId, int fxIndex, bool isInputFX);
    bool loadPluginPreset(const juce::String& trackId, int fxIndex, bool isInputFX,
                          const juce::String& presetPath,
                          const std::function<std::shared_ptr<void>()>& publicationLeaseFactory = {});
    bool savePluginPreset(const juce::String& trackId, int fxIndex, bool isInputFX,
                          const juce::String& presetPath, const juce::String& presetName);

    // A/B Comparison (Phase 19.16)
    bool storePluginABState(const juce::String& trackId, int fxIndex, bool isInputFX,
                            const juce::String& slot);
    bool loadPluginABState(const juce::String& trackId, int fxIndex, bool isInputFX,
                           const juce::String& slot,
                           const std::function<std::shared_ptr<void>()>& publicationLeaseFactory = {});
    juce::String getPluginActiveSlot(const juce::String& trackId, int fxIndex, bool isInputFX);

    // Session Archive (Phase 20.5)
    bool archiveSession(const juce::String& projectJsonPath, const juce::String& outputZipPath);
    bool unarchiveSession(const juce::String& zipPath, const juce::String& outputDir);

    // Phase Correlation Meter (Phase 20.10)
    float getPhaseCorrelation() const { return phaseCorrelationValue.load(std::memory_order_relaxed); }

    // Retired master Spectrum Analyzer compatibility endpoint. The frontend
    // does not consume this stream; keeping the endpoint avoids breaking older
    // clients without running a periodic FFT on the realtime thread.
    juce::var getSpectrumData();

    // MIDI diagnostics / plugin capabilities
    juce::var getMidiDiagnostics() const;
    juce::var getPluginCapabilities(const juce::String& pluginPath);
    juce::var getPluginCompatibilityMatrix();
    juce::var runEngineBenchmarks();

    // Built-in FX Oversampling (Phase 20.12)
    bool setBuiltInFXOversampling(const juce::String& trackId, int fxIndex, bool isInputFX, bool enabled);

    // Channel Strip EQ (Phase 19.18)
    void setChannelStripEQEnabled(const juce::String& trackId, bool enabled);
    bool getChannelStripEQEnabled(const juce::String& trackId) const;
    void setChannelStripEQParam(const juce::String& trackId, int paramIndex, float value);
    float getChannelStripEQParam(const juce::String& trackId, int paramIndex);

    // Pitch Corrector bridge methods (auto mode)
    juce::var getPitchCorrectorData(const juce::String& trackId, int fxIndex);
    void setPitchCorrectorParam(const juce::String& trackId, int fxIndex, const juce::String& param, float value);
    juce::var getPitchHistory(const juce::String& trackId, int fxIndex, int numFrames);

    // Pitch Corrector bridge methods (graphical mode)
    juce::var analyzePitchContour(const juce::String& trackId, const juce::String& clipId,
                                  std::function<bool()> shouldCancel = {});
    juce::var analyzePitchContourDirect(const juce::String& filePath, double offset, double duration,
                                        const juce::String& clipId,
                                        std::function<bool()> shouldCancel = {});
    juce::var applyPitchCorrection(const juce::String& trackId, const juce::String& clipId,
                                   const juce::var& notesJson, const juce::var& framesJson = juce::var(),
                                   float globalFormantSemitones = 0.0f,
                                    std::optional<double> windowStartSec = std::nullopt,
                                    std::optional<double> windowEndSec = std::nullopt,
                                    const juce::String& renderMode = "single",
                                    std::function<bool()> shouldCancel = {},
                                    double jobStartDelayMs = 0.0,
                                    int previewRenderGenerationToken = 0,
                                    std::function<bool(const std::function<void()>&)> guardedCommit = {});
    juce::var previewPitchCorrection(const juce::String& trackId, const juce::String& clipId, const juce::var& notesJson);
    juce::var startPitchScrubPreview(const juce::String& trackId, const juce::String& clipId,
                                     const juce::var& noteJson, const juce::var& framesJson = juce::var());
    bool updatePitchScrubPreview(const juce::String& clipId, float pitchRatio);
    bool stopPitchScrubPreview(const juce::String& clipId);
    juce::var getPitchScrubPreviewStatus(const juce::String& clipId = {});
    juce::var getPitchPreviewRoutingStatus(const juce::String& clipId = {});

    // Polyphonic pitch detection (Phase 6)
    juce::var analyzePolyphonic(const juce::String& trackId, const juce::String& clipId);
    juce::var extractMidiFromAudio(const juce::String& trackId, const juce::String& clipId);
    bool isPolyphonicDetectionAvailable() const;

    // Polyphonic pitch editing (Phase 7)
    juce::var applyPolyPitchCorrection(const juce::String& trackId, const juce::String& clipId, const juce::var& editedNotesJson);
    juce::var soloPolyNote(const juce::String& trackId, const juce::String& clipId, const juce::String& noteId);

    // Source separation (Phase 8 + Phase 10)
    juce::var separateStems(const juce::String& trackId, const juce::String& clipId);
    bool isStemSeparationAvailable() const;
    juce::var getAiToolsStatus();
    juce::var refreshAiToolsStatus();
    juce::var installAiTools(bool userConfirmedDownload);
    juce::var installAiTools(const juce::String& optionsJSON);
    juce::var resetAiTools();
    juce::var releaseIdleAIMemory();
    juce::var manageAceMusic(const juce::String& action, bool accepted, const juce::File& directory = {});
    // Called by the offline speech worker. Holds admission through child retirement.
    juce::var runSpeechModelJob(const std::function<juce::var()>& job);
    juce::var localAssistantOperation(const juce::String& action, const juce::String& payload);
    juce::var separateStemsAsync(const juce::String& trackId, const juce::String& clipId, const juce::String& optionsJSON);
    juce::var getStemSeparationProgress();
    bool cancelStemSeparation(const juce::String& requestId = {});
    void pollStemSeparationRecovery();
    void cancelAiToolsInstall();
    juce::var startAIGeneration(const juce::String& trackId,
                                const juce::String& modelId,
                                const juce::String& workflowId,
                                const juce::String& paramsJSON);
    juce::var getAIGenerationProgress();
    void cancelAIGeneration();

    // ARA Plugin Hosting (Phase 9)
    juce::var initializeARAForTrack(const juce::String& trackId, int fxIndex);
    juce::var addARAClip(const juce::String& trackId, const juce::String& clipId);
    juce::var removeARAClip(const juce::String& trackId, const juce::String& clipId);
    juce::var getARAStatusForTrack(const juce::String& trackId) const;
    juce::var shutdownARAForTrack(const juce::String& trackId);
    bool isARAActiveForTrack(const juce::String& trackId) const;

    // ControlSurfaceCallback overrides
    void onControlSurfaceTrackVolume(const juce::String& trackId, float value01) override;
    void onControlSurfaceTrackPan(const juce::String& trackId, float valueMinus1To1) override;
    void onControlSurfaceTrackMute(const juce::String& trackId, bool muted) override;
    void onControlSurfaceTrackSolo(const juce::String& trackId, bool soloed) override;
    void onControlSurfaceTrackRecordArm(const juce::String& trackId, bool armed) override;
    void onControlSurfaceTransportPlay() override;
    void onControlSurfaceTransportStop() override;
    void onControlSurfaceTransportRecord() override;
    void onControlSurfaceMasterVolume(float value01) override;
    float getTrackVolume01(const juce::String& trackId) const override;
    float getTrackPan(const juce::String& trackId) const override;
    bool getTrackMuted(const juce::String& trackId) const override;
    bool getTrackSoloed(const juce::String& trackId) const override;
    std::vector<juce::String> getTrackIds() const override;

    // AudioPlayHead — provides tempo/position to hosted VST3 plugins
    juce::Optional<juce::AudioPlayHead::PositionInfo> getPosition() const override;

private:
    friend class AIQualificationHarness;
    juce::File qualificationGeneratedAudioRoot;
    struct RealtimeResolvedSend
    {
        TrackProcessor::RealtimeSendInfo config;
        std::shared_ptr<juce::AudioBuffer<float>> destinationBuffer;
    };

    struct RealtimeTrackWork
    {
        juce::AudioBuffer<float> buffer;
        juce::MidiBuffer midi;
        int capacity = 0;
        int jobIndex = -1;
        TrackProcessor* processor = nullptr;
        uint64 graphGeneration = 0, automationEpoch = 0;
        double position = 0.0, rate = 44100.0;
        bool playing = false, excludedBySolo = false;
        bool shouldReadHardwareInput = false, hasActiveARA = false;
        bool prepared = false, processed = false;
    };
    struct RealtimeTrackEntry
    {
        juce::String id;
        juce::int64 playbackContinuityKey = 0;
        juce::AudioProcessorGraph::Node::Ptr node;
        TrackProcessor* processor = nullptr;
        std::shared_ptr<juce::AudioBuffer<float>> sidechainOutputBuffer;
        std::shared_ptr<juce::AudioBuffer<float>> sendAccumBuffer;
        std::vector<juce::String> sidechainSourceIds;
        TrackProcessor::SidechainRoutes sidechainRoutes;
        std::vector<std::shared_ptr<juce::AudioBuffer<float>>>
            sidechainSourceBuffers;
        std::vector<RealtimeResolvedSend> sends;
        bool hasIncomingSends = false;
        std::shared_ptr<RealtimeTrackWork> work;
    };

    struct DesiredFXStageSlot
    {
        int slotId = 0;
        juce::String automationKey = juce::Uuid().toString();
        juce::String name;
        juce::String type;
        juce::String pluginPath;
        juce::String pluginFormat;
        juce::String serializedState;
        bool bypassed = false;
        bool forceFloat = false;
    };

    struct DesiredFXStageSpec
    {
        std::vector<DesiredFXStageSlot> slots;
    };

    struct StageFXBypassDelayStorage
    {
        const juce::AudioProcessor* processor = nullptr;
        juce::AudioBuffer<double> ring;
        // Published by the control thread after state/model changes. JUCE's
        // AudioProcessor latency member itself is not atomic.
        std::atomic<int> publishedLatency { 0 };
        int writePosition = 0;
        int currentLatency = 0;
        int targetLatency = 0;
        int latencyRampRemaining = 0;
        int latencyRampLength = 0;
        bool latencyInitialised = false;
    };

    struct StageAutomationRoute
    {
        juce::String id, builtInParam, editorParam;
        int index = -1;
        juce::String parameterMeaning;
        uint64_t referenceGeneration = 0;
        std::shared_ptr<AutomationList> list;
        OpenStudioBuiltInAutomationDescriptor descriptor;
        std::shared_ptr<PluginParameterCapture::State> editorState;
        std::atomic<float> lastApplied { std::numeric_limits<float>::quiet_NaN() };
    };

    struct ActiveFXStageSlot
    {
        int slotId = 0;
        juce::String automationKey, automationPrefix;
        juce::String name;
        juce::String type;
        juce::String pluginPath;
        juce::String pluginFormat;
        bool bypassed = false;
        bool forceFloat = false;
        bool supportsDouble = false;
        std::shared_ptr<juce::AudioProcessor> processor;
        std::shared_ptr<PluginParameterCapture> parameterCapture;
        std::vector<std::shared_ptr<StageAutomationRoute>> automationRoutes;
        std::shared_ptr<ProcessorSafety> safety = std::make_shared<ProcessorSafety>();
        std::shared_ptr<StageFXBypassDelayStorage>
            bypassDelay;
    };

    struct ActiveFXStage
    {
        uint64 generation = 0;
        double sampleRate = 0.0;
        int preparedBlockSize = 0;
        ProcessingPrecisionMode precisionMode = ProcessingPrecisionMode::Float32;
        std::vector<ActiveFXStageSlot> slots;
    };
    static constexpr size_t maxRealtimeStageContinuitySlots = 64;
    static constexpr size_t maxRealtimeStageContinuityChannels = 128;
    struct StageFXContinuityState
    {
        const juce::AudioProcessor* processor = nullptr;
        int slotId = 0;
        uint64 stageGeneration = 0;
        std::array<double, maxRealtimeStageContinuityChannels>
            lastOutput {};
        int validChannels = 0;
        bool skippedLastBlock = false;
        float hostBypassWetMix = 1.0f;
        bool targetBypassed = false;
        std::array<double,
                   maxRealtimeStageContinuityChannels>
            endpointCorrection {};
        std::array<double,
                   maxRealtimeStageContinuityChannels>
            endpointCorrectionStep {};
        int endpointCorrectionSamplesRemaining = 0;
    };

    template <typename SampleType>
    static bool scheduleStageFXContinuityCorrection(
        juce::AudioBuffer<SampleType>& buffer,
        StageFXContinuityState& continuity,
        int rampSamples) noexcept;
    template <typename SampleType>
    static void applyStageFXContinuityCorrection(
        juce::AudioBuffer<SampleType>& buffer,
        StageFXContinuityState& continuity) noexcept;
    template <typename SampleType>
    static void rememberStageFXContinuity(
        const juce::AudioBuffer<SampleType>& buffer,
        StageFXContinuityState& continuity) noexcept;
    template <typename SampleType>
    bool prepareStageLatencyAlignedDry(
        const juce::AudioBuffer<SampleType>& source,
        juce::AudioBuffer<SampleType>& dry,
        StageFXBypassDelayStorage& storage,
        const juce::AudioProcessor& processor,
        int numSamples,
        bool writeDryOutput,
        bool advanceHistory) noexcept;
    template <typename SampleType>
    void applyStageHostBypassCrossfade(
        juce::AudioBuffer<SampleType>& wet,
        const juce::AudioBuffer<SampleType>& dry,
        int numSamples,
        StageFXContinuityState& continuity,
        bool bypassed) noexcept;

    struct RealtimeTrackSnapshot
    {
        std::vector<RealtimeTrackEntry> tracks;
        std::vector<int> processingOrder; // Sized during control-thread publication, never in the callback.
        int processingOrderCount = 0;
        std::unique_ptr<RealtimeTrackExecutor::Job[]> jobs;
    };
    static void runParallelTrackJob(void* context) noexcept;
    void drainRealtimeTrackExecution(); // Caller has stopped callback dispatch.
    void recordTrackHardwareInput(const RealtimeTrackEntry& entry,
                                     const float* const* inputs, int inputCount,
                                     int samples, juce::int64 blockPosition,
                                     uint64 captureGeneration = std::numeric_limits<uint64>::max());
    struct PublishedBuiltInProcessorOwner
    {
        std::shared_ptr<juce::AudioProcessor> processor;
        std::shared_ptr<const RealtimeTrackSnapshot> trackSnapshot;
        TrackProcessor* track = nullptr;
        bool bypassed = false;
    };
    using RealtimeRoutingBufferMap =
        std::map<juce::String,
                 std::shared_ptr<juce::AudioBuffer<float>>>;

    juce::MidiBuffer buildTrackMidiBlock(const juce::String& trackId, double blockStartTimeSeconds,
                                         int numSamples, double sampleRate, bool playing);
    void queueAllNotesOffForTrack(TrackProcessor& track, bool requestChase = true);
    void queueAllNotesOffForAllTracks(bool requestChase = true);
    void rolloverLoopRecordings(double newTakeStartSeconds);
    void applyProcessingPrecisionToTrack(TrackProcessor& track);
    static void resolveRealtimeRoutingBuffers(
        std::vector<RealtimeTrackEntry>& trackSnapshot,
        const RealtimeRoutingBufferMap& sidechainBuffers,
        const RealtimeRoutingBufferMap& sendBuffers);
    juce::CriticalSection reverbResponseOperationLock;
    juce::CriticalSection alignmentOperationLock, eqMatchOperationLock;
    PublishedBuiltInProcessorOwner getPublishedBuiltInProcessor(
        const juce::String& trackId,
        const juce::String& chainType,
        int fxIndex) const;
    void synchroniseBuiltInConfiguration(
        const PublishedBuiltInProcessorOwner& owner,
        const juce::String& chainType);
    void invalidateStageAutomationAfterRecall(juce::AudioProcessor* processor);
    void publishRealtimeTrackSnapshot(
        std::shared_ptr<const RealtimeTrackSnapshot> snapshot);
    void publishRealtimeMasterSnapshot(
        std::shared_ptr<const ActiveFXStage> snapshot);
    void publishRealtimeMonitoringSnapshot(
        std::shared_ptr<const ActiveFXStage> snapshot);
    void retireRealtimeSnapshotOwner(
        std::shared_ptr<const void> owner);
    void reclaimRetiredRealtimeSnapshotOwners();
    void rebuildRealtimeProcessingSnapshots();
    std::unique_ptr<juce::AudioProcessor> createProcessorForStageSlot(const DesiredFXStageSlot& slot,
                                                                      double sampleRate,
                                                                      int preparedBlockSize,
                                                                      ProcessingPrecisionMode precisionMode,
                                                                      juce::String& errorMessage);
    std::shared_ptr<ActiveFXStage> buildActiveFXStage(const DesiredFXStageSpec& spec,
                                                      double sampleRate,
                                                      int preparedBlockSize,
                                                      ProcessingPrecisionMode precisionMode,
                                                      bool monitoringStage,
                                                      juce::String& errorMessage);
    bool publishMasterStageSpec(const DesiredFXStageSpec& spec);
    bool publishMonitoringStageSpec(const DesiredFXStageSpec& spec);
    void syncStageSpecStateFromActive(DesiredFXStageSpec& spec, const std::shared_ptr<const ActiveFXStage>& activeStage);
    void rebindStageEditors(const std::shared_ptr<const ActiveFXStage>& oldStage,
                            const std::shared_ptr<const ActiveFXStage>& newStage,
                            bool monitoringStage);
    juce::String serialiseProcessorStateToBase64(juce::AudioProcessor* processor) const;
    bool applyBase64StateToProcessor(juce::AudioProcessor* processor, const juce::String& base64State) const;
    ActiveFXStageSlot* findActiveStageSlot(std::shared_ptr<ActiveFXStage>& stage, int slotId);
    const ActiveFXStageSlot* findActiveStageSlot(const std::shared_ptr<const ActiveFXStage>& stage, int slotId) const;
    const DesiredFXStageSlot* findDesiredStageSlot(const DesiredFXStageSpec& spec, int index) const;
    DesiredFXStageSlot* findDesiredStageSlot(DesiredFXStageSpec& spec, int index);
    // Set this AudioEngine as the AudioPlayHead on all plugins in a track
    void propagatePlayHead(TrackProcessor* track);
    // FFmpeg helpers for lossy encoding and sample rate conversion
    juce::File findFFmpegExe() const;
    bool convertWithFFmpeg(const juce::File& inputFile, const juce::File& outputFile,
                           const juce::String& format, double targetSampleRate, int quality,
                           int bitDepth, int numChannels,
                           const std::function<bool()>& keepRunning,
                           const juce::var& metadata = {}) const;
    // Device settings persistence
    uint64 recordingRequestGeneration = 0;
    RecordingOperationQueue recordingOperations;
    int pendingRecordingFinalizations = 0; // Message thread only.
    std::vector<std::function<void()>> recordingFinalizationWaiters;
    // Empty in production. Deterministic stalls run only on the disk worker.
    std::function<void()> recordingPreparationProbe, recordingFinalizationProbe;
    void prepareRecordingAsync(bool startTransport, std::optional<double> rolloverPosition,
                               uint64 generation, std::function<void(bool)> completion,
                               std::function<bool()> isCurrentRequest);
    void finalizeRecordingAsync(AudioRecorder::Pending audio, MIDIRecorder::Pending midi,
                                const juce::File& folder, double recordedTempo);
    struct RecordingCycle {
        juce::int64 start = 0, end = 0, captureStart = 0, captureEnd = 0;
        double rate = 0;
        int latency = 0;
    };
    RecordingCycle requestedRecordingCycle;
    // Bounds publish before end. The callback owns its pass count and reads only atomic bounds.
    std::atomic<juce::int64> recordCycleStart { 0 }, recordCycleEnd { 0 }, recordCycleCaptureLength { 0 };
    uint64 callbackCycleGeneration = 0;
    juce::int64 callbackCyclePass = 0;
    static void splitRecordedCycles(std::vector<AudioRecorder::CompletedRecording>&, RecordingCycle);
    void processDeviceAudioBlock(const float* const*, int, float* const*, int, int, const juce::AudioIODeviceCallbackContext&);
    void setTransportPositionInternal(double seconds, bool allowRollover);
    static juce::var runPreparedRecordingStartRegression(const juce::File& outputDirectory);
    std::map<juce::String, uint64> monitorRequestGenerations;
    std::map<juce::String, uint64> armRequestGenerations;
    uint64 nextInputRequest = 0;
    std::unique_ptr<juce::XmlElement> inputPermissionSavedSettings;
    void saveDeviceSettings();
    void loadDeviceSettings();
    void loadDeviceSettingsWithChannelCounts(int inputChannels, int outputChannels);
    void applyRoutedDeviceChannelPolicy(
        juce::AudioDeviceManager::AudioDeviceSetup& setup,
        int minimumInputChannels,
        int minimumOutputChannels) const;
    void refreshRoutedDeviceChannels();
    juce::var buildAudioDeviceSetupSnapshot(
        juce::AudioIODevice* device);
    void refreshAudioDeviceSetupSnapshot(
        juce::AudioIODevice* device);
    void changeListenerCallback(juce::ChangeBroadcaster* source) override;
    bool isMicrophonePermissionGrantedForInput() const;
    void requestMicrophonePermissionIfNeeded(std::function<void(bool)> completion);
    bool applyAudioDeviceSetup(
        const juce::String& type,
        const juce::String& input,
        const juce::String& output,
        double sampleRate,
        int bufferSize,
        juce::String& errorMessage,
        bool useDefaultDevices);
    juce::File getDeviceSettingsFile() const;
    void resetAudioCallbackWindowTelemetry() noexcept;
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
    void recordAudioCallbackTiming(double callbackProcessMs,
                                   double callbackEndWallTimeMs,
                                   double expectedBlockMs,
                                   uint64 callbackCounter,
                                   bool callbackStartedWhileRecording) noexcept;
    void recordAudioCallbackStageTiming(
        const std::array<double, 5>& stageProcessMs,
        double callbackEndWallTimeMs) noexcept;
#endif
#if JUCE_WINDOWS
    void registerWindowsAudioCallbackMMCSS() noexcept;
#endif
    void removeNAMTunerSubscribersForTrack(
        const juce::String& trackId);
    void refreshNAMTunerRoute();
    // MIDI message routing (Phase 2)
    void handleMIDIMessage(const juce::String& deviceName, int channel, const juce::MidiMessage& message,
                           bool disconnectRelease = false);
    
    juce::AudioDeviceManager deviceManager;
    mutable juce::CriticalSection audioDeviceSetupSnapshotLock;
    juce::var audioDeviceSetupSnapshot;
    std::atomic<uint64> audioDeviceSetupGeneration { 0 };
    std::atomic<bool> audioDeviceFaulted { false };
    std::unique_ptr<juce::AudioProcessorGraph> mainProcessorGraph;
    
    juce::AudioProcessorGraph::Node::Ptr audioInputNode;
    juce::AudioProcessorGraph::Node::Ptr audioOutputNode;
    
    // Track storage - ID-based system
    std::map<juce::String, TrackProcessor*> trackMap;  // ID -> Track
    std::map<juce::String, juce::AudioProcessorGraph::Node::Ptr> trackNodeMap;  // ID -> graph node
    std::vector<juce::String> trackOrder;  // Ordered list of track IDs for display/processing
    // Control-side shared owners remain available to editor/state code, but the
    // realtime callback never uses atomic<shared_ptr>. MSVC implements those
    // free-function atomics with one process-wide spin lock, which can priority-
    // invert a 16-sample ASIO callback behind a pre-empted UI diagnostics poll.
    // One reader epoch protects all three raw publications for a complete
    // callback; replaced owners are reclaimed only after that epoch drains.
    std::shared_ptr<const RealtimeTrackSnapshot> realtimeTrackSnapshot;
    std::atomic<const RealtimeTrackSnapshot*>
        realtimeTrackSnapshotForAudio { nullptr };
    std::atomic<const ActiveFXStage*>
        realtimeMasterFXSnapshotForAudio { nullptr };
    std::atomic<const ActiveFXStage*>
        realtimeMonitoringFXSnapshotForAudio { nullptr };
    std::atomic<std::uint32_t> realtimeSnapshotAudioReaders { 0 };
    RealtimeTrackExecutor realtimeTrackExecutor;
    int requestedRealtimeWorkers = -1;
    // Only the device-free regression scopes this while driving callbacks
    // synchronously. Never configurable by the app or a hardware probe.
    double regressionTrackCollectionBudgetMs = 0.0;
    std::atomic<int> probeTrackRecoveryGraceMicroseconds { 0 };
    const RealtimeTrackSnapshot* pendingParallelSnapshot = nullptr;
    std::atomic<uint64> parallelTrackBlocks { 0 }, parallelTrackRejectedJobs { 0 };
    std::atomic<uint64> parallelQuarantinedBlocks { 0 };
    std::atomic<uint64> parallelLastFailureCallback { 0 };
    juce::File probeRecordingDirectory;
    // Enabled solely by the explicit physical-device recording acceptance harness.
    bool recordingContinuityReview = false;
    uint64 recordingReviewNextDeviceFrame = 0, recordingReviewBlockDeviceFrame = 0;
    juce::CriticalSection realtimeSnapshotRetirementLock;
    std::vector<std::shared_ptr<const void>>
        retiredRealtimeSnapshotOwners;
    std::atomic<bool>
        realtimeSnapshotsPublishedBeforeCallbackRegistration {
            false
        };
    
    // Audio Recorder (Phase 2)
    AudioRecorder audioRecorder;
    MIDIRecorder midiRecorder;
    std::vector<MIDIRecorder::CompletedMIDIRecording> lastCompletedMIDIClips;
    PlaybackEngine playbackEngine;
    PeakCache peakCache;
    std::atomic<bool> isPlaying { false };
    std::shared_ptr<PluginAutomationClock> pluginAutomationClock = std::make_shared<PluginAutomationClock>();
    std::atomic<bool> isRecordMode { false };
    std::atomic<uint64> recordingCaptureGeneration { 0 }; // Odd during take/cursor publication.
    std::atomic<bool> recordingDeviceInterrupted { false };
    std::atomic<bool> isRendering { false };  // Blocks audio callback during offline render
    std::atomic<bool> projectTransitionSuspended { false };
    std::atomic<int> lastOfflineRenderSourceReadMisses { 0 };
    std::atomic<bool> lastOfflineRenderSourceReadFailed { false };
    juce::CriticalSection offlineRenderTransactionLock;
    std::atomic<bool> isLooping { false };
    // The callback advances this integral sample cursor. Control-thread seeks
    // publish atomically and the callback uses one stable value per block, so a
    // seek cannot tear a double or be overwritten by an in-flight callback.
    std::atomic<juce::int64> currentSamplePosition { 0 };
    double currentSampleRate = 44100.0;
    int contiguousInputChannels = 0;
    std::atomic<double> transportSampleRate { 44100.0 };
    int currentBlockSize = 512;  // Device buffer size for re-preparing plugins after render
    std::atomic<int> namRackOversamplingFactor { 4 };
    enum class AudioMonitoringMode { automatic, manual, direct };
    std::atomic<AudioMonitoringMode> audioMonitoringMode { AudioMonitoringMode::automatic };
    int inputLatencySamples = 0;  // Device input latency for recording compensation
    std::atomic<double> lastAudioBlockWallTimeMs { 0.0 };
    std::atomic<double> lastAudioBlockDurationMs { 0.0 };
    std::atomic<int> lastAudioBlockSamples { 0 };
    std::atomic<double> lastAudioCallbackProcessMs { 0.0 };
    std::atomic<double> maxAudioCallbackProcessMs { 0.0 };
    std::atomic<uint64> audioCallbackCounter { 0 };
    const DeviceStartup deviceStartupMode;
    std::atomic<unsigned int> hardwareCallbackRegistrationCount { 0 };
    void registerHardwareAudioCallback();
    std::atomic<uint64> audioCallbackDeadlineMissCount { 0 };
    std::atomic<uint64> lifetimeAudioCallbackDeadlineMissCount { 0 };
    std::atomic<uint64> lastAudioCallbackDeadlineMissCounter { 0 };
    std::atomic<double> lastAudioCallbackDeadlineMissProcessMs { 0.0 };
    std::atomic<bool> lastAudioCallbackDeadlineMissWhileRecording { false };
    std::atomic<uint64> oversizedAudioCallbackCount { 0 };
    std::atomic<double> previousAudioCallbackArrivalWallTimeMs { 0.0 };
    std::atomic<uint64> audioCallbackArrivalGapCount { 0 };
    std::atomic<uint64> lastAudioCallbackArrivalGapCounter { 0 };
    std::atomic<double> lastAudioCallbackArrivalGapMs { 0.0 };
    std::atomic<double> maxAudioCallbackArrivalGapMs { 0.0 };
    std::atomic<uint64> audioDeviceStartCount { 0 };
    std::atomic<uint64> audioDeviceStopCount { 0 };
    std::atomic<uint64> audioDeviceErrorCount { 0 };
    std::atomic<double> lastAudioDeviceStartWallTimeMs { 0.0 };
    std::atomic<double> lastAudioDeviceStopWallTimeMs { 0.0 };
    std::atomic<double> lastAudioDeviceErrorWallTimeMs { 0.0 };
    static constexpr int audioCallbackWindowSeconds = 10;
    static constexpr int audioCallbackHistogramBins = 1024;
    static constexpr double audioCallbackHistogramBinWidthMs = 0.005;
    static constexpr int audioCallbackHistogramCellCount =
        audioCallbackWindowSeconds * audioCallbackHistogramBins;
    static constexpr int audioCallbackStageCount = 5;
    static constexpr uint64 audioCallbackStageSampleInterval = RealtimeCallbackTrace::sampleInterval;
    enum AudioCallbackStageIndex
    {
        audioCallbackStagePlayback = 0,
        audioCallbackStageTracksFX,
        audioCallbackStageMasterMonitoring,
        audioCallbackStageMeteringSync,
        audioCallbackStageOverhead
    };
    struct AudioCallbackStageWindow
    {
        std::array<std::atomic<uint64>, audioCallbackHistogramCellCount>
            durationHistogram {};
        std::array<std::atomic<uint64>, audioCallbackWindowSeconds>
            maxNanoseconds {};
    };
    // Each cell packs a wall-clock second epoch in the high 32 bits and a
    // count/value in the low 32 bits. The callback is the sole writer; message
    // thread diagnostics can therefore read an exact, lock-free rolling set of
    // one-second buckets without clearing memory on the realtime thread.
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
    std::array<std::atomic<uint64>, audioCallbackHistogramCellCount>
        audioCallbackDurationHistogram {};
    std::array<std::atomic<uint64>, audioCallbackWindowSeconds>
        audioCallbackWindowMissCounts {};
    std::array<std::atomic<uint64>, audioCallbackWindowSeconds>
        audioCallbackWindowMaxNanoseconds {};
    std::array<AudioCallbackStageWindow, audioCallbackStageCount>
        audioCallbackStageWindows {};
    RealtimeCallbackTrace realtimeCallbackTrace;
#endif
    std::atomic<double> firstAudioCallbackTelemetryWallTimeMs { 0.0 };
    std::atomic<bool> windowsAudioCallbackMMCSSRequested { false };
    std::atomic<bool> windowsAudioCallbackMMCSSActive { false };
    std::atomic<bool> windowsAudioCallbackMMCSSPriorityApplied { false };
    std::atomic<uint32_t> windowsAudioCallbackMMCSSTaskIndex { 0 };
    std::atomic<uint32_t> windowsAudioCallbackMMCSSError { 0 };
    std::atomic<uint32_t> windowsAudioCallbackThreadId { 0 };
    std::atomic<uint32_t> windowsAudioCallbackMMCSSGeneration { 1 };
    std::atomic<uint64> audioCallbackScopedNoDenormalsCount { 0 };
    std::atomic<int> audioCallbackTrackBufferResizeCount { 0 };
    std::atomic<int> audioCallbackPitchScrubBufferResizeCount { 0 };
    std::atomic<int> audioCallbackSidechainBufferResizeCount { 0 };
    TunerPitchTracker tunerPitchTracker;
    std::atomic<bool> namTunerActive { false };
    std::atomic<bool> tunerAudioDeviceRunning { false };
    // Generation, start channel, and channel count are published as one value
    // so the audio callback can never observe a route assembled from two
    // different UI-thread updates.
    std::atomic<std::uint64_t> tunerInputRoute {
        0x00000000ffff0000ULL
    };
    juce::String tunerSourceTrackId;
    std::map<juce::String, juce::String> tunerSubscribers;
    std::vector<juce::String> tunerSubscriberOrder;
    std::atomic<bool> firstCallbackAfterTransportStartPending { false };
    double tempo = 120.0;  // Message/offline-thread BPM state.
    std::atomic<double> realtimeTempo { 120.0 };
    // Hosted processors query the playhead from the audio callback while the
    // message thread may edit the signature. Publish each scalar atomically so
    // getPosition() never participates in a C++ data race.
    std::atomic<int> timeSigNumerator { 4 };
    std::atomic<int> timeSigDenominator { 4 };
    Metronome metronome;

    // Punch In/Out (Phase 3.1)
    std::atomic<bool> punchEnabled { false };
    std::atomic<double> punchStartTime { 0.0 };  // seconds
    std::atomic<double> punchEndTime { 0.0 };     // seconds

    // Loop Recording (Phase 3.2)
    int loopTakeCounter = 0;

    // Tempo map — sorted list of {timeSeconds, bpm} markers. The normal
    // no-marker callback path avoids its lock entirely.
    struct TempoMarker { double timeSeconds; double bpm; double ppqFromFirstMarker = 0.0; };
    std::vector<TempoMarker> tempoMarkers;
    mutable juce::CriticalSection tempoMapLock;
    std::atomic<bool> hasTempoMarkers { false };

    // Dither mode for render (0=off, 1=TPDF, 2=noise-shaped). Set by renderProjectWithDither.
    std::atomic<int> pendingDitherMode_ { 0 };

    juce::File projectAudioFolder;
    std::vector<AudioRecorder::CompletedRecording> lastCompletedClips;  // Clips from last recording session
    
    // Plugin Management (Phase 3)
    PluginManager pluginManager;
    PluginWindowManager pluginWindowManager;
    
    // MIDI Management (Phase 2)
    std::unique_ptr<MIDIManager> midiManager;
    std::atomic<int> midiLateEventCount { 0 };
    std::atomic<int> midiMaxEventsPerBlock { 0 };
    std::atomic<int> midiLastComputedSampleOffset { 0 };
    std::atomic<int> midiLastInputFanoutCount { 0 };
    std::atomic<int> midiMaxInputFanoutCount { 0 };
    std::atomic<int> midiMappedParameterUpdateCount { 0 };
    ProcessingPrecisionMode processingPrecisionMode { ProcessingPrecisionMode::Float32 };
    
    // Master FX (Phase 5)
    DesiredFXStageSpec desiredMasterStageSpec;
    DesiredFXStageSpec desiredMonitoringStageSpec;
    std::shared_ptr<const ActiveFXStage> realtimeMasterFXSnapshot;
    std::shared_ptr<const ActiveFXStage> realtimeMonitoringFXSnapshot;
    int nextMasterStageSlotId = 1;
    int nextMonitoringStageSlotId = 1;
    std::atomic<uint64> masterStageGeneration { 0 };
    std::atomic<uint64> monitoringStageGeneration { 0 };
    std::atomic<int> masterStageBuildFailureCount { 0 };
    std::atomic<int> monitoringStageBuildFailureCount { 0 };
    std::atomic<double> masterStageLastBuildMs { 0.0 };
    std::atomic<double> monitoringStageLastBuildMs { 0.0 };
    std::atomic<float> masterVolume { 1.0f };
    std::atomic<float> masterPan { 0.0f };
    StudioFinishControl finishControl;
    StudioFinish liveFinish;
    std::atomic<float> masterOutputLevel { 0.0f }; // Peak level of master output
    std::atomic<float> lastPostTrackPlaybackPeak { 0.0f };
    std::atomic<float> lastPostMonitoringInputPeak { 0.0f };
    std::atomic<float> lastPostMasterFXPeak { 0.0f };
    std::atomic<float> lastPostMonitoringFXPeak { 0.0f };
    std::atomic<float> lastFinalOutputPeak { 0.0f };
    // Exact per-callback device-output evidence. Non-finite values are replaced
    // with silence at the final boundary; finite audio is never limited/gated.
    static constexpr size_t maxTrackedDeviceOutputChannels = 64;
    std::array<float, maxTrackedDeviceOutputChannels>
        previousDeviceOutputSamples {};
    std::atomic<uint64> deviceOutputNonFiniteSampleCount { 0 };
    std::atomic<uint64> deviceOutputDiscontinuityCandidateCount { 0 };
    std::atomic<uint64> lastDeviceOutputDiscontinuityCallback { 0 };
    std::atomic<float> lastDeviceOutputDiscontinuityPeak { 0.0f };
    std::atomic<float> lastDeviceOutputDiscontinuityDelta { 0.0f };
    std::atomic<uint64> lastDeviceOutputDiscontinuityDeadlineMissCount { 0 };
    std::atomic<int> lastActiveOutputChannels { 0 };
    std::atomic<int> lastCallbackInputChannels { 0 };
    std::atomic<int> lastCallbackOutputChannels { 0 };
    std::atomic<int> lastReturnedRecordingClipCount { 0 };
    std::atomic<uint64> lastAudioCallbackCounter { 0 };

    // REAPER-style master peak meter decimation — matches the 10Hz metering timer.
    // At 32-sample ASIO blocks (1378 callbacks/sec), updating every 4096 samples
    // gives ~11 updates/sec — one fresh value per timer tick with no wasted work.
    static constexpr int MASTER_METER_UPDATE_SAMPLES = 4096;
    int   masterMeterSampleCount { 0 };
    float masterMeterPeakAccum   { 0.0f };
    std::atomic<bool> masterClipLatched { false };

    // Cached master pan gains — recalculated only when pan changes (avoids
    // cos/sin every audio callback, ~94 trig calls/sec at 48kHz/512)
    std::atomic<float> cachedMasterPanL { 1.0f };
    std::atomic<float> cachedMasterPanR { 1.0f };

    // Master automation (volume/pan curves)
    AutomationList masterVolumeAutomation;
    AutomationList masterTrimVolumeAutomation;
    std::atomic<float> masterTrimVolumeDB { 0.0f }, masterTrimGain { 1.0f };
    juce::AudioBuffer<float> reusableMasterAutomationBuffer;
    AutomationList masterPanAutomation;
    std::map<juce::String, std::shared_ptr<AutomationList>> stageAutomationLists;
    juce::CriticalSection stageAutomationBindingLock;
    void bindStageAutomation(ActiveFXStageSlot&, bool monitoring);
    void handlePluginParameterReferenceClear(const juce::var& edit);
    void remapMIDILearnFX(const juce::String& trackId, const juce::String& chain, int fromIndex, int toIndex, bool removed);
    AutomationList* resolveMasterAutomation(const juce::String& id) const;
    float stageAutomationDefault(const juce::String& id) const;
    struct AutomationPreviewState
    {
        juce::String trackId, parameterId, meaning;
        float originalValue = 0.0f;
        AutomationMode originalMode = AutomationMode::Off;
        bool writing = false;
        uint64_t referenceGeneration = 0;
        AutomationList* list = nullptr;
        TrackProcessor* trackOwner = nullptr;
        juce::AudioProcessorGraph::Node::Ptr nodeOwner;
        std::shared_ptr<void> auxiliaryOwner;
        std::shared_ptr<juce::AudioProcessor> processorOwner;
        std::shared_ptr<AutomationList> listOwner;
        std::shared_ptr<const ActiveFXStage> stageOwner;
    };
    std::map<juce::String, AutomationPreviewState> automationPreviews;
    juce::CriticalSection automationPreviewLock;
    std::atomic<juce::uint64> automationPreviewCleared { 0 }, automationPreviewGeneration { 0 };
    std::optional<AutomationPreviewState> resolveAutomationPreview(const juce::String& trackId, const juce::String& parameterId);
    bool applyAutomationPreviewManualValue(const AutomationPreviewState& target, float value);
    void applyStageAutomation(const ActiveFXStageSlot&, double timeSeconds, int numSamples = 0, double sampleRate = 44100.0);

    // Master mono downmix
    std::atomic<bool> masterMono { false };
    std::atomic<bool> masterMuted { false };

    // Lua Scripting
    ScriptEngine scriptEngine;

    // Audio Analysis (Phase 9)
    AudioAnalyzer audioAnalyzer;

    // Control Surface Support (Phase 3.10)
    ControlSurfaceManager controlSurfaceManager;

    // Timecode/Sync (Phase 3.9)
    TimecodeSyncManager timecodeSyncManager;

    // Video Integration (Phase 3.8)
    VideoReader videoReader;

    // DDP Export (Phase 3.15)
    DDPExporter ddpExporter;

    // Clip Launch / Trigger (Phase 4.1)
    TriggerEngine triggerEngine;

    // Session Interchange (Phase 3.14)
    SessionInterchange sessionInterchange;

    // Pre-allocated buffers — avoids heap allocs on the audio thread
    juce::AudioBuffer<float> reusableTrackBuffer;
    juce::AudioBuffer<float> reusableMasterBuffer;
    juce::AudioBuffer<float> inputOnlyOutputSink;
    juce::AudioBuffer<double> reusableMasterBufferDouble;
    juce::AudioBuffer<float> reusableStageFXDryBuffer;
    juce::AudioBuffer<double> reusableStageFXDryBufferDouble;
    juce::AudioBuffer<float> reusablePitchScrubBuffer;
    juce::MidiBuffer reusableMasterMidiBuffer, reusableMonitoringMidiBuffer;
    float stageFXBypassRampStep = 1.0f / 882.0f;
    int stageFXContinuityRampSamples = 353;
    std::array<StageFXContinuityState,
               maxRealtimeStageContinuitySlots>
        masterFXContinuity {};
    std::array<StageFXContinuityState,
               maxRealtimeStageContinuitySlots>
        monitoringFXContinuity {};
    // Counts successful endpoint bridge applications. An isolated busy skip
    // can contribute once on fallback entry and once on the recovery block.
    std::atomic<int> masterFXFallbackReuseCount { 0 };
    std::atomic<int> monitoringFXFallbackReuseCount { 0 };
    std::atomic<int> masterFXBusySkipCount { 0 };
    std::atomic<int> monitoringFXBusySkipCount { 0 };

    // Sidechain routing (Phase 4.4)
    // Stores per-track output buffers after processing, so downstream tracks
    // can use them as sidechain input.  Key = trackId.  Buffers are pre-allocated
    // in audioDeviceAboutToStart and reused every callback.
    std::map<juce::String, std::shared_ptr<juce::AudioBuffer<float>>> sidechainOutputBuffers;

    // Send accumulation buffers — each track has a buffer where incoming sends are mixed.
    // Pre-allocated in audioDeviceAboutToStart and reused every callback.
    std::map<juce::String, std::shared_ptr<juce::AudioBuffer<float>>> sendAccumBuffers;

    // Current pan law (applied to all tracks)
    std::atomic<PanLaw> currentPanLaw { PanLaw::Linear };

    // Cached solo state — avoids scanning all tracks every callback
    std::atomic<bool> cachedAnySoloed { false };

    // MIDI Learn (Phase 19.7)
    std::atomic<bool> midiLearnActive { false };
    juce::String midiLearnTrackId;
    int midiLearnPluginIndex = -1;
    int midiLearnParamIndex = -1;
    juce::String midiLearnChainType { "track" };
    juce::String midiLearnBuiltInParamId;
    std::vector<MIDILearnMapping> midiLearnMappings;
    juce::CriticalSection midiLearnLock;
    std::atomic<uint64_t> midiLearnEpoch { 1 };

    // A/B Comparison (Phase 19.16)
    struct StoredPluginABState
    {
        juce::String base64State;
        std::weak_ptr<juce::AudioProcessor> processorIdentity;
        juce::String trackId;
        bool isInputFX = false;
    };
    struct ActivePluginABSlot
    {
        juce::String slot;
        std::weak_ptr<juce::AudioProcessor> processorIdentity;
        juce::String trackId;
        bool isInputFX = false;
    };
    // Index-based lookup remains convenient, but every value is bound to the
    // exact processor owner so reorder/remove/reinsert cannot misapply state.
    void invalidatePluginABStatesForTrack(const juce::String& trackId);
    void invalidatePluginABStatesForTrackChain(const juce::String& trackId, bool isInputFX);
    mutable juce::CriticalSection pluginABStateLock;
    std::map<juce::String, StoredPluginABState> pluginABStates;
    std::map<juce::String, ActivePluginABSlot> pluginActiveSlots;

    // Phase Correlation Meter (Phase 20.10)
    std::atomic<float> phaseCorrelationValue { 1.0f };  // -1 to +1
    // Running accumulators for phase correlation (updated on audio thread)
    double phaseCorr_sumLR { 0.0 };
    double phaseCorr_sumLL { 0.0 };
    double phaseCorr_sumRR { 0.0 };
    int phaseCorrSampleCount { 0 };
    static constexpr int PHASE_CORR_UPDATE_SAMPLES = 4096;

    // Compatibility counters retained for debug-schema stability after the
    // unused master FFT was removed from the callback.
    std::atomic<uint64> spectrumFftPublishCount { 0 };
    std::atomic<uint64> spectrumFftLockMissCount { 0 };

    // Polyphonic Pitch Detection (Phase 6) — lazy-loaded
    PolyPitchDetector polyPitchDetector;
    bool polyModelLoadAttempted = false;
    juce::CriticalSection polyAnalysisLock;

    // Polyphonic Pitch Editing (Phase 7)
    PolyResynthesizer polyResynthesizer;
    // Cache last analysis result per clip for reuse in editing
    std::map<juce::String, PolyPitchDetector::PolyAnalysisResult> polyAnalysisCache;

    // Source Separation (Phase 8 + Phase 10) — Python subprocess
    StemSeparator stemSeparator;
    AITrackEngine aiTrackEngine;
    AIResourceCoordinator aiResources;
    LocalAssistant localAssistant;
    std::atomic<AIResourceCoordinator::Token> assistantResourceToken { 0 };
    std::atomic<AIResourceCoordinator::Token> flashResourceToken { 0 };
    std::atomic<AIResourceCoordinator::Token> generationResourceToken { 0 }, separationResourceToken { 0 }, installResourceToken { 0 };
    void reconcileAIResources();

    juce::String separationRequestId, separationRecoveryId, separationJournalState;
    double lastSeparationProgressPollMs = 0.0;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (AudioEngine)
    MessageThreadLifetime deferredCallbacks;
};
