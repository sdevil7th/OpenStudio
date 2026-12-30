#include "AudioDeviceConfigurationRegression.h"

namespace
{
// The backend supplies all input buffers and discards all outputs in memory.
class MicrophoneFixtureManager final : public juce::AudioDeviceManager
{
    void createAudioDeviceTypes(juce::OwnedArray<juce::AudioIODeviceType>& types) override
    {
        types.add(new AudioDeviceConfigurationRegression::Type("Microphone fixture"));
    }
};

constexpr int micFixtureRate = 48000;
float microphoneFixtureSample(int frame)
{
    const int frequency = frame < micFixtureRate/2 || frame >= 7*micFixtureRate/2 ? 880 : 317;
    return static_cast<float>(0.2 * std::sin(juce::MathConstants<double>::twoPi * frequency * frame / micFixtureRate));
}

juce::var recordMicrophoneFixture(const std::function<void(const char*,bool)>& check,
                                  const juce::File& vault, const juce::var& consent)
{
    constexpr int block = 512;
    MicrophoneFixtureManager manager;
    juce::AudioDeviceManager::AudioDeviceSetup setup;
    setup.inputDeviceName = setup.outputDeviceName = "Interface";
    setup.sampleRate = micFixtureRate;
    setup.bufferSize = block;
    const auto error = manager.initialise(2, 2, nullptr, false, "Interface", &setup);
    auto* device = dynamic_cast<AudioDeviceConfigurationRegression::Device*>(manager.getCurrentAudioDevice());
    check("microphone_fixture_opens_only_virtual_duplex_device", error.isEmpty() && device != nullptr);
    if (device == nullptr) return {};
    VoiceReferenceRecorder recorder(manager);
    const auto inputs = recorder.handle("voiceMicInputs", {});
    auto settings = consent.clone();
    const auto session = juce::Uuid().toDashedString();
    auto* options = settings.getDynamicObject();
    options->removeProperty("filePath");
    options->setProperty("session", session);
    options->setProperty("device", inputs["device"]);
    options->setProperty("channel", 1);
    options->setProperty("start", 0.5);
    options->setProperty("duration", 3.0);
    const auto started = recorder.handle("voiceMicStart", settings);
    check("microphone_fixture_lists_and_starts_selected_channel", inputs["channels"].size() == 2
          && started["phase"].toString() == "recording");
    if (!static_cast<bool>(started["success"])) return {};

    juce::AudioBuffer<float> source(2, block), output(2, block);
    double monitoredPeak = 0;
    for (int offset=0; offset<4*micFixtureRate; offset+=block)
    {
        const int frames = juce::jmin(block, 4*micFixtureRate-offset);
        for (int i=0; i<frames; ++i)
        {
            source.setSample(0, i, -0.75f);
            source.setSample(1, i, microphoneFixtureSample(offset+i));
        }
        device->processBlock(source, output, frames);
        monitoredPeak = juce::jmax(monitoredPeak, static_cast<double>(output.getMagnitude(0, frames)));
    }
    const auto live = recorder.handle("voiceMicStatus", settings);
    const auto stopped = recorder.handle("voiceMicStop", settings);
    check("microphone_fixture_records_four_seconds_with_meter_and_no_monitoring",
          monitoredPeak == 0 && static_cast<double>(live["level"]) > 0.05
          && stopped["phase"].toString() == "stopped" && static_cast<double>(stopped["seconds"]) == 4);

    const auto preview = recorder.handle("voiceMicPreview", settings);
    float previewError = 0;
    source.clear();
    for (int offset=0; offset<3*micFixtureRate+block; offset+=block)
    {
        device->processBlock(source, output, block);
        for (int i=0; i<block; ++i)
        {
            const float expected = offset+i < 3*micFixtureRate ? microphoneFixtureSample(micFixtureRate/2+offset+i) : 0.0f;
            for (int ch=0; ch<output.getNumChannels(); ++ch)
                previewError = juce::jmax(previewError, std::abs(output.getSample(ch,i)-expected));
        }
    }
    const auto done = recorder.handle("voiceMicStatus", settings);
    check("microphone_fixture_auditions_three_second_interval_on_both_outputs",
          preview["phase"].toString() == "preview" && done["phase"].toString() == "stopped" && previewError < 1.0e-6f);
    auto take = recorder.beginSave(session);
    if (!take) return {};
    auto denied = settings.clone();
    denied.getDynamicObject()->setProperty("confirmed", false);
    const auto rejected = take->save(denied, vault);
    recorder.finishSave(session, false);
    check("microphone_fixture_consent_denial_leaves_no_owned_audio", !static_cast<bool>(rejected["success"])
          && vault.findChildFiles(juce::File::findFiles, false, "*.voice").isEmpty());
    take = recorder.beginSave(session);
    if (!take) return {};
    const auto result = take->save(settings, vault);
    recorder.finishSave(session, static_cast<bool>(result["success"]));
    check("microphone_fixture_success_retires_session", static_cast<bool>(result["success"])
          && !static_cast<bool>(recorder.handle("voiceMicStatus", settings)["success"]));
    return result["reference"];
}
}

// Headless checks. No physical device, OS recording or speaker playback.
void runVoiceReferenceRecorderRegression(const std::function<void(const char*,bool)>& check)
{
    using Recorder=VoiceReferenceRecorder;
    juce::AudioDeviceManager manager;
    Recorder recorder(manager);
    recorder.take=std::make_shared<Recorder::Take>(16000,4);
    recorder.session=juce::Uuid().toDashedString();
    recorder.mode=Recorder::Mode::record;
    recorder.activeChannels=2; recorder.packedChannel=1; recorder.physicalChannel=3;
    recorder.listening.store(true);
    const float unrelated[]{-1,-1,-1,-1}, microphone[]{.1f,.2f,.3f,.4f};
    const float* inputs[]{unrelated,microphone};
    float left[]{1,1,1,1},right[]{1,1,1,1};
    float* outputs[]{left,right};
    recorder.audioDeviceIOCallbackWithContext(inputs,2,outputs,2,4,{});
    recorder.audioDeviceIOCallbackWithContext(inputs,2,outputs,2,4,{});
    recorder.settle();
    check("microphone_captures_selected_input_up_to_capacity_without_monitoring",
          recorder.take->length==4 && recorder.written.load()==4 && left[0]==0 && right[3]==0
          && std::equal(microphone,microphone+4,recorder.take->samples.getReadPointer(0)));
    recorder.mode=Recorder::Mode::preview; recorder.listening.store(true);
    recorder.cursor=1; recorder.playEnd=3; recorder.step=1;
    recorder.audioDeviceIOCallbackWithContext(nullptr,0,outputs,2,4,{});
    check("microphone_auditions_only_selected_interval",
          recorder.playbackDone.load() && left[0]==microphone[1] && right[1]==microphone[2] && left[2]==0 && right[3]==0);
    recorder.settle();
    const auto session=recorder.session;
    check("microphone_stale_or_duplicate_save_rejected", !recorder.beginSave("expired") && recorder.beginSave(session)!=nullptr && !recorder.beginSave(session));
    recorder.finishSave(session,false);
    recorder.mode=Recorder::Mode::record; recorder.listening.store(true); recorder.audioDeviceStopped();
    recorder.settle();
    check("microphone_interrupted_device_cannot_publish_reference", recorder.interrupted.load() && !recorder.beginSave(session));
    recorder.discard();
    check("microphone_discard_releases_private_take", !recorder.take && recorder.session.isEmpty());
}
