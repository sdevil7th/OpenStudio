#include "MediaPreviewPlayer.h"
#include "AudioEngine.h"

namespace
{
class MediaPreviewTestDevice final : public juce::AudioIODevice
{
public:
    explicit MediaPreviewTestDevice(int outputs) : AudioIODevice("Media preview fixture", "Offline fixture"), outputCount(outputs) {}
    juce::StringArray getOutputChannelNames() override { return outputCount == 1 ? juce::StringArray { "Mono" } : juce::StringArray { "Left", "Right" }; }
    juce::StringArray getInputChannelNames() override { return {}; }
    juce::Array<double> getAvailableSampleRates() override { return { 48000.0 }; }
    juce::Array<int> getAvailableBufferSizes() override { return { 1024 }; }
    int getDefaultBufferSize() override { return 1024; }
    juce::String open(const juce::BigInteger&, const juce::BigInteger&, double, int) override { return "Offline fixture cannot open hardware"; }
    void close() override {}
    bool isOpen() override { return false; }
    void start(juce::AudioIODeviceCallback*) override {}
    void stop() override {}
    bool isPlaying() override { return false; }
    juce::String getLastError() override { return {}; }
    int getCurrentBufferSizeSamples() override { return 1024; }
    double getCurrentSampleRate() override { return 48000; }
    int getCurrentBitDepth() override { return 32; }
    juce::BigInteger getActiveOutputChannels() const override { return juce::BigInteger(outputCount == 1 ? 1 : 3); }
    juce::BigInteger getActiveInputChannels() const override { return {}; }
    int getOutputLatencyInSamples() override { return 0; }
    int getInputLatencyInSamples() override { return 0; }
private:
    int outputCount;
};
}

juce::var MediaPreviewPlayer::runRegression()
{
    auto* report = new juce::DynamicObject();
    juce::Array<juce::var> checks;
    const auto check = [&checks](const char* id, bool passed)
    {
        auto* entry = new juce::DynamicObject();
        entry->setProperty("id", id);
        entry->setProperty("pass", passed);
        checks.add(juce::var(entry));
    };
    juce::TemporaryFile stereo(".wav"), mono(".wav"), longFile(".wav");
    const auto fixture = [](const juce::File& file, int channels, int frames, double rate)
    {
        juce::AudioBuffer<float> buffer(channels, 8192);
        for (int ch = 0; ch < channels; ++ch)
            for (int i = 0; i < buffer.getNumSamples(); ++i) buffer.setSample(ch, i, ch == 0 ? 0.25f : -0.125f);
        std::unique_ptr<juce::OutputStream> stream = file.createOutputStream();
        juce::WavAudioFormat format;
        auto writer = format.createWriterFor(stream, juce::AudioFormatWriterOptions()
            .withSampleRate(rate).withNumChannels(channels).withBitsPerSample(32)
            .withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
        if (!writer) return false;
        for (int offset = 0; offset < frames; offset += buffer.getNumSamples())
            if (!writer->writeFromAudioSampleBuffer(buffer, 0, juce::jmin(buffer.getNumSamples(), frames - offset))) return false;
        return true;
    };
    const bool filesReady = fixture(stereo.getFile(), 2, 44100, 44100)
        && fixture(mono.getFile(), 1, 48000, 48000)
        && fixture(longFile.getFile(), 2, 192000 * 100, 192000);
    check("fixtures_created", filesReady);
    if (filesReady)
    {
        MediaPreviewPlayer preview;
        const juce::String owner("first-panel"), other("second-panel");
        juce::AudioBuffer<float> output(2, 1024);
        const auto draw = [&](int channels = 2) {
            output.clear();
            preview.render(output.getArrayOfWritePointers(), channels, output.getNumSamples(), 48000);
        };
        const auto waitFor = [&](const juce::String& session, const char* expected) {
            for (int attempt = 0; attempt < 2500; ++attempt)
            {
                const auto state = preview.status(session)["state"].toString();
                if (state == expected) return true;
                if (state == "error" && juce::String(expected) != "error") return false;
                juce::Thread::sleep(2);
            }
            return false;
        };
        check("missing_device_reported", preview.start(owner, stereo.getFile().getFullPathName())["state"].toString() == "error");
        preview.setDeviceAvailable(true);
        preview.start(owner, stereo.getFile().getFullPathName());
        check("async_stereo_preparation", waitFor(owner, "playing"));
        draw(); draw();
        const float defaultGain = juce::Decibels::decibelsToGain(-12.0f);
        check("stereo_resampling_and_default_level", std::abs(output.getSample(0, 800) - 0.25f * defaultGain) < 0.001f
            && std::abs(output.getSample(1, 800) + 0.125f * defaultGain) < 0.001f);
        const auto firstPosition = static_cast<double>(preview.status(owner)["position"]);
        check("independent_sample_clock", std::abs(firstPosition - 2048.0 / 48000) < 1.0e-8);
        preview.setVolume(owner, -60); draw(); draw();
        check("preview_mute", output.getMagnitude(0, output.getNumSamples()) == 0);
        preview.setVolume(owner, 0); draw(); draw(1);
        check("mono_output_fold", std::abs(output.getSample(0, 800) - 0.0625f) < 0.001f);
        preview.seek(owner, 0.5);
        check("seek_prepares_source", waitFor(owner, "playing"));
        draw(); draw();
        check("seek_clock_and_audio", std::abs(static_cast<double>(preview.status(owner)["position"]) - (0.5 + 2048.0 / 48000)) < 1.0e-8
            && std::abs(output.getSample(0, 800) - 0.25f) < 0.001f);
        for (int i = 0; i < 30; ++i) draw();
        check("end_of_file_reported", preview.status(owner)["state"].toString() == "ended"
            && static_cast<double>(preview.status(owner)["position"]) == 1.0);
        draw(); check("end_of_file_silent", output.getMagnitude(0, output.getNumSamples()) == 0);
        preview.start(owner, stereo.getFile().getFullPathName(),0.1,0.5,true);
        check("speech_match_prepared",waitFor(owner,"playing"));
        draw();draw();
        const auto left=output.getSample(0,800),right=output.getSample(1,800);
        check("speech_audition_rms_gain",std::abs(std::sqrt((left*left+right*right)*0.5f)-juce::Decibels::decibelsToGain(-30.0f))<0.001f);
        preview.start(owner, stereo.getFile().getFullPathName());
        check("speech_gain_does_not_leak",std::abs(static_cast<double>(preview.status(owner)["volumeDb"])+12)<0.001);
        preview.stop(owner);
        juce::Thread::sleep(30);
        draw();
        check("stop_cancels_loading", preview.status(owner)["state"].toString() == "stopped" && output.getMagnitude(0, output.getNumSamples()) == 0);
        preview.start(owner, stereo.getFile().getFullPathName());
        preview.start(other, mono.getFile().getFullPathName());
        check("rapid_switch_latest_file", waitFor(other, "playing") && preview.status(other)["path"].toString() == mono.getFile().getFullPathName());
        preview.stop(owner); draw(); draw();
        check("old_panel_cannot_stop_new_panel", preview.status(other)["state"].toString() == "playing"
            && std::abs(output.getSample(0, 800) - output.getSample(1, 800)) < 1.0e-6f && output.getSample(0, 800) > 0.05f);
        check("new_panel_resets_safe_audition_level", static_cast<float>(preview.status(other)["volumeDb"]) == -12.0f);
        preview.start(other, mono.getFile().getFullPathName(), 0.2, 0.2125);
        check("bounded_take_audition_prepared", waitFor(other, "playing"));
        draw();
        check("bounded_take_audition_end_and_silent_suffix", preview.status(other)["state"].toString() == "ended"
            && std::abs(static_cast<double>(preview.status(other)["position"]) - 0.2125) < 1e-9
            && output.getMagnitude(0, 600) > 0.01f && output.getMagnitude(600, 424) == 0);
        preview.start(other, mono.getFile().getFullPathName(), 2, 3);
        check("out_of_file_audition_range_reported", waitFor(other, "error"));
        preview.start(other, longFile.getFile().getFullPathName());
        check("large_file_preparation", waitFor(other, "playing"));
        {
            const juce::ScopedLock guard(preview.lock);
            check("large_file_uses_bounded_streaming", preview.player && preview.player->getFullyDecodedSourceCount() == 0
                && preview.player->getAudioDataCachedFileCount() == 1);
        }
        preview.seek(other, 80);
        check("streamed_seek_preparation", waitFor(other, "playing"));
        // Read-ahead is intentionally nonblocking. Let its worker fill the
        // requested window; this is not a storage-latency benchmark.
        juce::Thread::sleep(150); draw(); draw();
        check("streamed_seek_audio", output.getMagnitude(0, output.getNumSamples()) > 0.01f);
        preview.setDeviceAvailable(false); draw();
        check("device_loss_stops_preview", preview.status(other)["state"].toString() == "error" && output.getMagnitude(0, output.getNumSamples()) == 0);
        preview.setDeviceAvailable(true);
        preview.start(other, stereo.getFile().getSiblingFile("missing-audition-file.wav").getFullPathName());
        check("missing_file_reported", waitFor(other, "error"));
        preview.start(other, mono.getFile().getFullPathName());
        check("retry_after_error", waitFor(other, "playing"));
        {
            const juce::ScopedLock guard(preview.lock);
            preview.heartbeat = juce::Time::getMillisecondCounter() - 5001;
        }
        draw();
        check("orphaned_panel_timeout", preview.status(other)["state"].toString() == "stopped" && output.getMagnitude(0, output.getNumSamples()) == 0);

        // Exercise the real AudioEngine output path, including its single-output
        // scratch layout. No hardware device or visible app window is opened.
        for (int channels : { 1, 2 })
        {
            MediaPreviewTestDevice device(channels);
            auto engine = std::make_unique<AudioEngine>(AudioEngine::DeviceStartup::offline);
            engine->audioDeviceAboutToStart(&device);
            engine->setTransportPosition(3);
            engine->mediaPreview.start(owner, stereo.getFile().getFullPathName());
            for (int i = 0; i < 2500 && engine->mediaPreview.status(owner)["state"].toString() == "loading"; ++i) juce::Thread::sleep(2);
            const auto callback = [&] {
                output.clear();
                engine->audioDeviceIOCallbackWithContext(nullptr, 0, output.getArrayOfWritePointers(), channels, 1024, {});
            };
            callback(); callback();
            check(channels == 1 ? "host_mono_output" : "host_stereo_output", output.getMagnitude(0, 1024) > 0.01f);
            check(channels == 1 ? "mono_transport_untouched" : "stereo_transport_untouched",
                !engine->isTransportPlaying() && !engine->isTransportRecording()
                && engine->getTransportPosition() == 3 && engine->getPlaybackEngine().getClipSnapshot().empty()
                && engine->getDeviceManager().getCurrentAudioDevice() == nullptr);
            engine->setMasterMute(true); callback();
            check(channels == 1 ? "mono_master_mute" : "stereo_master_mute", output.getMagnitude(0, 1024) == 0);
            engine->setMasterMute(false);
            engine->setMasterVolume(0); callback();
            check(channels == 1 ? "mono_master_level" : "stereo_master_level", output.getMagnitude(0, 1024) == 0);
            engine->setMasterVolume(1);
            engine->setTransportPlaying(true); callback();
            check(channels == 1 ? "mono_parallel_transport" : "stereo_parallel_transport",
                engine->getTransportPosition() > 3 && output.getMagnitude(0, 1024) > 0.01f);
            engine->setTransportPlaying(false);
            engine->addTrack("silent-export-fixture");
            juce::TemporaryFile exported(".wav");
            const bool rendered = engine->renderProject("master", 0, 0.1, exported.getFile().getFullPathName(), "wav", 48000, 32, 2, false, false, 0);
            juce::AudioFormatManager formats; formats.registerBasicFormats();
            std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(exported.getFile()));
            juce::AudioBuffer<float> renderedAudio(2, 4800); renderedAudio.clear();
            const bool read = reader && reader->read(&renderedAudio, 0, 4800, 0, true, true);
            check(channels == 1 ? "mono_export_excludes_preview" : "stereo_export_excludes_preview",
                rendered && read && renderedAudio.getMagnitude(0, 4800) == 0
                && engine->mediaPreview.status(owner)["state"].toString() == "stopped");
            engine->audioDeviceStopped();
        }
    }
    bool passed = true;
    for (const auto& entry : checks) passed = passed && static_cast<bool>(entry["pass"]);
    report->setProperty("checks", checks);
    report->setProperty("overallPass", passed);
    report->setProperty("listening", "not_asserted");
    report->setProperty("hardware", "not_asserted");
    return report;
}
