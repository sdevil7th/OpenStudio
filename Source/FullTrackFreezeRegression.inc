#include "AudioDeviceConfigurationRegression.h"

juce::var AudioEngine::runFullTrackFreezeRegression(const juce::File& directory)
{
    constexpr double sampleRate = 48000.0;
    constexpr int callbackSize = 256;
    constexpr int excerptFrames = 192000;
    constexpr int sourceBlockFrames = 65536;
    constexpr int sourceBlocks = 129;
    constexpr double sourceOffsetFrames = 345678.25;
    constexpr double excerptDuration = excerptFrames / sampleRate;
    constexpr float tolerance = 2.0e-5f;
    const juce::String trackId = "full-track-freeze-fixture";
    const juce::String liveClipId = "freeze-original-clip";
    const juce::String frozenClipId = "freeze-printed-clip";

    auto* report = new juce::DynamicObject();
    juce::Array<juce::var> checks;
    bool passed = true;
    const auto check = [&](const char* id, bool pass, const juce::var& detail)
    {
        auto* row = new juce::DynamicObject();
        row->setProperty("id", id);
        row->setProperty("pass", pass);
        row->setProperty("detail", detail);
        checks.add(juce::var(row));
        passed = passed && pass;
    };
    const auto finish = [&]
    {
        report->setProperty("overallPass", passed);
        report->setProperty("checks", checks);
        report->setProperty("sampleRate", sampleRate);
        report->setProperty("callbackFrames", callbackSize);
        report->setProperty("sourceFrames", sourceBlockFrames * sourceBlocks);
        report->setProperty("sourceOffsetSamples", sourceOffsetFrames);
        report->setProperty("comparedFramesPerExport", excerptFrames);
        report->setProperty("physicalAudio", "not_asserted");
        report->setProperty("subjectiveAudio", "not_asserted");
        report->setProperty("deadlineQualification", "deferred");
        return juce::var(report);
    };

    const auto created = directory.createDirectory();
    check("freeze_fixture_directory", created.wasOk(), created.getErrorMessage());
    if (created.failed()) return finish();

    auto mode = std::make_shared<AudioDeviceConfigurationRegression::OpenMode>(AudioDeviceConfigurationRegression::OpenMode::normal);
    AudioDeviceConfigurationRegression::Device device("Offline fixture", "Full Track Freeze", mode);
    const auto deviceError = device.open(juce::BigInteger(), juce::BigInteger(3), sampleRate, callbackSize);
    if (deviceError.isEmpty())
    {
        requestedRealtimeWorkers = 0;
        audioDeviceAboutToStart(&device);
    }
    const bool deviceReady = deviceError.isEmpty() && deviceManager.getCurrentAudioDevice() == nullptr;
    check("freeze_uses_synthetic_device", deviceReady, "48 kHz/256 frames with no physical device.");
    if (!deviceReady) return finish();

    // The decoded stereo source exceeds the engine's 64 MiB per-source cache.
    // Keep the full source temporary while retaining the short comparison WAVs.
    juce::TemporaryFile sourceFile(directory.getChildFile("freeze-stream-source.wav"));
    const auto source = sourceFile.getFile();
    juce::WavAudioFormat format;
    std::unique_ptr<juce::OutputStream> stream = source.createOutputStream();
    auto writer = format.createWriterFor(stream, juce::AudioFormatWriterOptions{}
        .withSampleRate(sampleRate).withNumChannels(2).withBitsPerSample(16));
    juce::AudioBuffer<float> pattern(2, sourceBlockFrames);
    for (int frame = 0; frame < sourceBlockFrames; ++frame)
    {
        pattern.setSample(0, frame, 0.30f + 0.06f * std::sin(static_cast<float>(frame) * 0.026f));
        pattern.setSample(1, frame, 0.21f + 0.05f * std::cos(static_cast<float>(frame) * 0.042f));
    }
    bool sourceWritten = writer != nullptr;
    for (int block = 0; sourceWritten && block < sourceBlocks; ++block)
        sourceWritten = writer->writeFromAudioSampleBuffer(pattern, 0, sourceBlockFrames);
    writer.reset();

    const auto mountLive = [&]
    {
        return addPlaybackClip(trackId, source.getFullPathName(), 0.0, excerptDuration,
                               sourceOffsetFrames / sampleRate, 0.0, 0.0, 0.0, liveClipId);
    };
    const bool trackAdded = addTrack(trackId, "audio") == trackId;
    const bool mounted = sourceWritten && trackAdded && mountLive()
        && addTrackBuiltInFX(trackId, "OpenStudio Gain Phase", false)
        && setBuiltInPluginParam(trackId, "track", 0, "gain", -6.0f);
    const bool streaming = mounted && playbackEngine.getAudioDataCachedFileCount() == 1
        && playbackEngine.getFullyDecodedSourceCount() == 0;
    check("freeze_mounts_fractional_streaming_source", streaming,
          "The live clip uses read-ahead, a fractional source offset and a -6 dB insert.");
    if (!streaming)
    {
        if (trackAdded) removeTrack(trackId);
        return finish();
    }

    const juce::ScopedValueSetter<juce::File> audioFolder(projectAudioFolder, directory);
    setMetronomeEnabled(false);
    setMasterVolume(1.0f);
    setTrackVolume(trackId, -12.0f);
    setTrackPan(trackId, -0.22f);
    setTrackStereoWidth(trackId, 68.0f);
    auto* processor = trackMap.at(trackId);

    const auto render = [&](const char* name, juce::AudioBuffer<float>& audio)
    {
        const auto output = directory.getChildFile(juce::String(name) + ".wav");
        double renderRate = 0.0;
        return renderProject("master", 0.0, excerptDuration, output.getFullPathName(),
                             "wav", sampleRate, 32, 2, false, false, 0.0)
            && readAudioFileForParity(output, audio, renderRate)
            && renderRate == sampleRate && audio.getNumChannels() == 2 && audio.getNumSamples() == excerptFrames;
    };
    const auto difference = [&](const juce::AudioBuffer<float>& reference, const juce::AudioBuffer<float>& actual,
                                int referenceStart, int frames)
    {
        if (reference.getNumSamples() < referenceStart + frames || actual.getNumSamples() < frames)
            return 1.0f;
        float error = 0.0f;
        for (int channel = 0; channel < 2; ++channel)
            for (int frame = 0; frame < frames; ++frame)
            {
                const auto sample = actual.getSample(channel, frame);
                if (!std::isfinite(sample)) return 1.0f;
                error = juce::jmax(error, std::abs(reference.getSample(channel, referenceStart + frame) - sample));
            }
        return error;
    };
    const auto checkCallback = [&](const char* name, const juce::AudioBuffer<float>& reference)
    {
        // The three stopped seeks give the read-ahead worker time to supply a
        // prepared region. These comparisons measure PCM, not deadline timing.
        juce::AudioBuffer<float> output(2, callbackSize);
        float maximumError = 0.0f;
        for (const int region : { 0, excerptFrames / 2, excerptFrames - 2 * callbackSize })
        {
            float error = 1.0f;
            for (int attempt = 0; attempt < 40 && error >= tolerance; ++attempt)
            {
                isPlaying.store(false);
                setTransportPosition(region / sampleRate);
                if (attempt > 0) juce::Thread::sleep(5);
                isPlaying.store(true);
                output.clear();
                audioDeviceIOCallbackWithContext(nullptr, 0, output.getArrayOfWritePointers(), 2, callbackSize, {});
                isPlaying.store(false);
                error = difference(reference, output, region, callbackSize);
            }
            maximumError = juce::jmax(maximumError, error);
        }
        setTransportPosition(0.0);
        check(name, maximumError < tolerance, maximumError);
    };
    const auto mountFrozen = [&](const juce::var& result)
    {
        if (!static_cast<bool>(result["success"]) || result["captureStage"].toString() != "postInsert") return false;
        const auto printPath = result["filePath"].toString();
        if (!addPlaybackClip(trackId, printPath, static_cast<double>(result["startTime"]),
                             static_cast<double>(result["duration"]), 0.0, 0.0, 0.0, 0.0, frozenClipId))
            return false;
        removePlaybackClipById(trackId, liveClipId);
        return setTrackFreezePlayback(trackId, true) && !processor->getTrackFXBypassed(0);
    };
    const auto restoreLive = [&]
    {
        if (!mountLive()) return false;
        removePlaybackClipById(trackId, frozenClipId);
        return unfreezeTrack(trackId) && setTrackFreezePlayback(trackId, false)
            && !processor->getTrackFXBypassed(0);
    };

    juce::AudioBuffer<float> live, frozen, restored;
    const bool liveRendered = render("freeze-live", live);
    check("freeze_live_export_reference", liveRendered && live.getMagnitude(0, excerptFrames) > 0.02f,
          "The native export contains the active insert, fader, pan and width.");
    if (liveRendered) checkCallback("freeze_live_callback_matches_export", live);

    const auto freezeResult = freezeTrack(trackId);
    const bool frozenMounted = mountFrozen(freezeResult);
    check("freeze_publishes_post_insert_print", frozenMounted,
          frozenMounted ? juce::var("The print plays without altering the insert's bypass state.") : freezeResult);
    const bool frozenRendered = frozenMounted && render("freeze-printed", frozen);
    const auto frozenError = frozenRendered && liveRendered ? difference(live, frozen, 0, excerptFrames) : 1.0f;
    check("freeze_streamed_export_parity", frozenError < tolerance, frozenError);
    if (frozenRendered) checkCallback("freeze_printed_callback_matches_export", frozen);

    const bool liveRestored = restoreLive();
    const bool restoredRendered = liveRestored && render("freeze-unfrozen", restored);
    const auto restoredError = restoredRendered && liveRendered ? difference(live, restored, 0, excerptFrames) : 1.0f;
    check("freeze_unfrozen_export_parity", restoredError < tolerance, restoredError);
    if (restoredRendered) checkCallback("freeze_unfrozen_callback_matches_export", restored);

    // The insert's internal signal exceeds 0 dBFS. It is brought back into
    // range by the live fader, so an integer freeze print would change the mix.
    setTrackVolume(trackId, -24.0f);
    const bool gainRaised = setBuiltInPluginParam(trackId, "track", 0, "gain", 18.0f);
    juce::AudioBuffer<float> loudLive, loudPrint, loudFrozen;
    const bool loudLiveRendered = liveRestored && gainRaised && render("freeze-headroom-live", loudLive);
    const auto loudResult = loudLiveRendered ? freezeTrack(trackId) : juce::var();
    double printRate = 0.0;
    const bool rawPrintReadable = static_cast<bool>(loudResult["success"])
        && readAudioFileForParity(juce::File(loudResult["filePath"].toString()), loudPrint, printRate);
    const auto rawPrintPeak = rawPrintReadable ? loudPrint.getMagnitude(0, loudPrint.getNumSamples()) : 0.0f;
    const bool loudRendered = rawPrintReadable && printRate == sampleRate && mountFrozen(loudResult)
        && render("freeze-headroom-printed", loudFrozen);
    const auto loudError = loudRendered ? difference(loudLive, loudFrozen, 0, excerptFrames) : 1.0f;
    check("freeze_print_preserves_internal_headroom", rawPrintPeak > 1.0f && loudError < tolerance, rawPrintPeak);
    check("freeze_headroom_export_parity", loudError < tolerance, loudError);
    removeTrack(trackId);

    const auto unreadablePath = directory.getNonexistentChildFile("freeze-broken-source", ".wav");
    const juce::String unreadableTrack = "freeze-unreadable-fixture";
    PlaybackEngine::ClipInfo unavailable(unreadablePath, 0.0, 1.0, unreadableTrack);
    unavailable.clipId = "unreadable-clip";
    const bool unreadablePrepared = addTrack(unreadableTrack, "audio") == unreadableTrack
        && playbackEngine.rememberMissingClip(unavailable)
        && unreadablePath.replaceWithText("This path exists, but it cannot be decoded as a WAV.");
    const auto unreadableResult = unreadablePrepared ? freezeTrack(unreadableTrack) : juce::var();
    check("freeze_rejects_unreadable_source_without_print", unreadablePrepared
        && !static_cast<bool>(unreadableResult["success"]) && unreadableResult["error"].toString().isNotEmpty()
        && unreadableResult["filePath"].toString().isEmpty()
        && directory.findChildFiles(juce::File::findFiles, false, "freeze_" + unreadableTrack + "_*.wav").isEmpty(),
        unreadableResult);
    removeTrack(unreadableTrack);
    return finish();
}
