#include "AudioEngine.h"
#include <cmath>
#include "LauncherMIDIMerger.h"
#include "MIDILauncherRegression.inc"
#include "LauncherStretchRegression.inc"

juce::var TriggerEngine::runRegression()
{
    auto* report = new juce::DynamicObject(); juce::Array<juce::var> checks; bool passed = true;
    const auto check = [&](const juce::String& name, bool ok) { auto* value = new juce::DynamicObject(); value->setProperty("name", name); value->setProperty("pass", ok); checks.add(value); passed = passed && ok; };
    const auto folder = juce::File::getSpecialLocation(juce::File::tempDirectory).getNonexistentChildFile("launcher-contract", {}, false); folder.createDirectory();
    const auto file = folder.getChildFile("source.wav");
    { juce::AudioBuffer<float> audio(2, 44100); for (int ch = 0; ch < 2; ++ch) for (int i = 0; i < 44100; ++i) audio.setSample(ch, i, .1f + .05f * static_cast<float>(i) / 44100);
      std::unique_ptr<juce::OutputStream> stream = file.createOutputStream(); juce::WavAudioFormat wav; auto writer = wav.createWriterFor(stream, juce::AudioFormatWriterOptions().withSampleRate(44100).withNumChannels(2).withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint)); if (writer) writer->writeFromAudioSampleBuffer(audio, 0, 44100); }
    const auto slot = [&](const juce::String& id, double duration, const juce::String& mode = "loop", const juce::String& follow = "none", double beats = 4) -> juce::var {
        auto* source = new juce::DynamicObject(); source->setProperty("filePath", file.getFullPathName()); source->setProperty("name", id); source->setProperty("duration", duration); source->setProperty("offset", .1); source->setProperty("volumeDB", 0); source->setProperty("fadeIn", 0); source->setProperty("fadeOut", 0);
        auto* value = new juce::DynamicObject(); value->setProperty("id", id); value->setProperty("clip", juce::var(source)); value->setProperty("mode", mode); value->setProperty("follow", follow); value->setProperty("followBeats", beats); return value;
    };
    auto* doc = new juce::DynamicObject(); juce::var document(doc); doc->setProperty("numTracks", 2); doc->setProperty("numSlots", 3); doc->setProperty("trackIds", juce::Array<juce::var> {"a", "b"});
    doc->setProperty("slots", juce::Array<juce::var> { juce::Array<juce::var>{slot("a0", .02, "loop", "next", .25), slot("a1", .4), juce::var()}, juce::Array<juce::var>{slot("b0", .5), slot("b1", .5), juce::var()} });
    const std::atomic<bool> cancelled { false }; juce::String error; auto grid = prepare(document, cancelled, error); check("prepare_real_audio_sources", grid != nullptr && error.isEmpty());
    TriggerEngine engine; engine.publish(grid, "fixture"); engine.setQuantize(TriggerQuantizeMode::Bar);
    juce::AudioBuffer<float> a(2, 512), b(2, 512); double time = .25;
    const auto process = [&](int count = 512, bool playing = true) { a.clear(); b.clear(); a.applyGain(0); for (int ch = 0; ch < 2; ++ch) for (int i = 0; i < count; ++i) { a.setSample(ch, i, .03f); b.setSample(ch, i, .03f); } { Block block(engine, time, count, 48000, playing); block.replaceAudio("a", a); block.replaceAudio("b", b); } time += count / 48000.0; };
    check("valid_scene_request", engine.triggerScene(0)); process();
    check("queued_is_native_not_optimistic_playing", engine.getGridState()["slots"][0]["state"].toString() == "queued" && a.getSample(0, 0) == .03f);
    bool aligned = false, boundaryAudio = false;
    while (time < 2.01) { const double start = time; process(); if (start < 2 && time > 2) { const int first = static_cast<int>(std::ceil((2 - start) * 48000 - 1e-6)); aligned = first > 0 && a.getSample(0, first - 1) == .03f && b.getSample(0, first - 1) == .03f; boundaryAudio = std::abs(a.getSample(0, first) - .105f) < .0001f && std::abs(b.getSample(0, first) - .105f) < .0001f; } }
    check("sample_boundary_scene_alignment_and_resampling", aligned && boundaryAudio);
    while (time < 2.14) process(); check("loop_follow_uses_total_beats_not_wrapped_position", engine.getGridState()["slots"][1]["state"].toString() == "playing");
    engine.setQuantize(TriggerQuantizeMode::None); engine.triggerScene(1); process();
    check("capture_can_begin_mid_source", engine.startCapture("take")); const double captureStart = time; process(); process(); engine.finishCapture(); const auto captured = engine.getCapture();
    check("capture_finishes_without_a_future_callback", static_cast<bool>(captured["ready"]) && captured["rows"].isArray() && captured["rows"].getArray()->size() == 2);
    bool windows = true; for (const auto& row : *captured["rows"].getArray()) windows = windows && std::abs(static_cast<double>(row["start"]) - captureStart) < 1e-8 && std::abs(static_cast<double>(row["duration"]) - 1024.0 / 48000) < 1e-8 && static_cast<double>(row["sourcePosition"]) > 0;
    check("capture_records_actual_offset_and_interval", windows); check("capture_acknowledged_once", engine.discardCapture("take") && !engine.discardCapture("take"));
    engine.triggerSlot(0,1);engine.startCapture("audio-tempo-edit");engine.setBaseTempo(123);process();
    check("legacy_audio_capture_allows_live_tempo_edits",static_cast<bool>(engine.getGridState()["capturing"])&&engine.getGridState()["captureError"].toString().isEmpty());
    engine.finishCapture();engine.discardCapture("audio-tempo-edit");engine.setBaseTempo(120);
    process(); check("stop_returns_audio_to_arrangement", a.getSample(0, 0) == .03f && b.getSample(0, 0) == .03f);
    engine.triggerScene(1); process(); engine.triggerScene(2); process(); check("empty_scene_stops_existing_lanes", engine.getGridState()["slots"][1]["state"].toString() == "stopped");
    engine.triggerSlot(0, 1); process(); time += 1; process(); check("seek_discontinuity_stops_launcher", engine.getGridState()["slots"][1]["state"].toString() == "stopped");
    engine.triggerSlot(0, 1); process(); process(512, false); check("transport_stop_is_authoritative", engine.getGridState()["slots"][1]["state"].toString() == "stopped");
    const std::atomic<bool> abort { true }; error.clear(); check("cancelled_preparation_is_not_published", !prepare(document, abort, error));
    doc->setProperty("numTracks", 33); error.clear(); check("oversized_grid_rejected", !prepare(document, cancelled, error)); doc->setProperty("numTracks", 2);
    // Independent clocks exercise meter/tempo conversion, modes and retained silence.
    auto timingDoc = document.clone();
    timingDoc["slots"].getArray()->getReference(0).getArray()->getReference(0).getDynamicObject()->setProperty("follow", "none");
    timingDoc["slots"].getArray()->getReference(0).getArray()->getReference(0).getDynamicObject()->setProperty("mode", "oneShot");
    auto* toggleSlot = timingDoc["slots"].getArray()->getReference(0).getArray()->getReference(1).getDynamicObject();
    toggleSlot->setProperty("mode", "toggle"); toggleSlot->getProperty("clip").getDynamicObject()->setProperty("duration", .02);
    error.clear(); auto modesGrid = prepare(timingDoc, cancelled, error); TriggerEngine modes; modes.publish(modesGrid,"modes"); modes.setQuantize(TriggerQuantizeMode::None);
    double modeTime = 0;
    const auto modeBlock = [&] { a.clear(); Block block(modes, modeTime,512,48000,true); block.replaceAudio("a",a); modeTime += 512.0/48000; };
    modes.triggerSlot(0,0); for(int i=0;i<4;++i) modeBlock();
    check("one_shot_releases_at_source_end", modes.getGridState()["slots"][0]["state"].toString()=="stopped");
    modes.triggerSlot(0,1); for(int i=0;i<8;++i) modeBlock();
    check("toggle_loops_until_retrigger", modes.getGridState()["slots"][1]["state"].toString()=="playing" && a.getMagnitude(0,512)>.1f);
    modes.triggerSlot(0,1); modeBlock(); check("toggle_retrigger_stops", modes.getGridState()["slots"][1]["state"].toString()=="stopped");
    modes.setMeter(3,4); modes.setTempoMarkers(R"([{"time":0.25,"tempo":60}])"); modes.setQuantize(TriggerQuantizeMode::Bar); modeTime=.5; modeBlock(); modes.triggerScene(1);
    bool beforeBoundary=false, afterBoundary=false;
    while(modeTime<2.77) { const double start=modeTime;modeBlock(); if(start<2.75&&modeTime>2.75) {const int boundary=static_cast<int>(std::ceil((2.75-start)*48000-1e-6));beforeBoundary=boundary>0&&a.getSample(0,boundary-1)==0;afterBoundary=std::abs(a.getSample(0,boundary)-.105f)<.0001f;} }
    check("three_four_bar_boundary_follows_tempo_map",beforeBoundary&&afterBoundary);
    modes.stopAll();modes.setTempoMarkers("[]");modes.setMeter(4,4);modes.setQuantize(TriggerQuantizeMode::Bar);modes.triggerSlot(0,0);modeBlock();modes.stopSlot(0,0);modeBlock();
    check("queued_launch_can_be_cancelled",modes.getGridState()["slots"][0]["state"].toString()=="stopped");
    modes.reset();modesGrid.reset();
    auto silenceDoc=timingDoc.clone();auto* oneShot=silenceDoc["slots"].getArray()->getReference(0).getArray()->getReference(0).getDynamicObject();oneShot->setProperty("follow","next");oneShot->setProperty("followBeats",.25);
    error.clear();auto silenceGrid=prepare(silenceDoc,cancelled,error);TriggerEngine silence;silence.publish(silenceGrid,"silence");silence.setQuantize(TriggerQuantizeMode::None);silence.startCapture("silent-gaps");silence.triggerSlot(0,0);
    for(int i=0;i<16;++i){a.clear();Block block(silence,i*512.0/48000,512,48000,true);block.replaceAudio("a",a);}silence.finishCapture();
    const auto silentTake=silence.getCapture();bool hasSilence=false;if(const auto* rows=silentTake["rows"].getArray())for(const auto& row:*rows)hasSilence=hasSilence||(!static_cast<bool>(row["audible"])&&static_cast<double>(row["duration"])>.09);
    check("capture_retains_owned_silence_before_follow",hasSilence);silence.reset();silenceGrid.reset();
    error.clear();auto overflowGrid=prepare(timingDoc,cancelled,error);TriggerEngine overflow;overflow.publish(overflowGrid,"overflow");overflow.setQuantize(TriggerQuantizeMode::None);overflow.startCapture("bounded");overflow.triggerSlot(0,1);
    for(int i=0;i<4100;++i){Block block(overflow,i*.02,960,48000,true);}const auto bounded=overflow.getGridState();
    check("capture_limit_is_explicit_and_bounded",static_cast<bool>(bounded["captureOverflow"])&&static_cast<bool>(bounded["captureReady"])&&static_cast<int>(bounded["captureRows"])==maxCaptureRows);overflow.reset();overflowGrid.reset();
    auto missingDoc=timingDoc.clone();missingDoc["slots"].getArray()->getReference(0).getArray()->getReference(0)["clip"].getDynamicObject()->setProperty("filePath",folder.getChildFile("missing.wav").getFullPathName());
    error.clear();auto missingGrid=prepare(missingDoc,cancelled,error);TriggerEngine missing;missing.publish(missingGrid,"missing");
    check("missing_source_has_native_error_and_cannot_launch",missingGrid&&!missing.triggerSlot(0,0)&&missing.getGridState()["slots"][0]["state"].toString()=="error");missing.reset();missingGrid.reset();
    engine.reset(); grid.reset(); check("owned_fixture_cleanup", folder.isAChildOf(juce::File::getSpecialLocation(juce::File::tempDirectory)) && folder.getFileName().startsWith("launcher-contract") && folder.deleteRecursively());
    report->setProperty("checks", checks); report->setProperty("overallPass", passed); report->setProperty("subjectiveAudioQuality", "not_asserted"); return report;
}
namespace {
class LauncherTestDevice final : public juce::AudioIODevice {
public:
    LauncherTestDevice() : AudioIODevice("Launcher fixture", "Offline fixture") {}
    juce::StringArray getOutputChannelNames() override { return { "L", "R" }; }
    juce::StringArray getInputChannelNames() override { return {}; }
    juce::Array<double> getAvailableSampleRates() override { return {48000}; }
    juce::Array<int> getAvailableBufferSizes() override { return {1024}; }
    int getDefaultBufferSize() override { return 1024; }
    juce::String open(const juce::BigInteger&, const juce::BigInteger&, double, int) override { return "Offline only"; }
    void close() override {} bool isOpen() override { return false; }
    void start(juce::AudioIODeviceCallback*) override {} void stop() override {} bool isPlaying() override { return false; }
    juce::String getLastError() override { return {}; } int getCurrentBufferSizeSamples() override { return 1024; }
    double getCurrentSampleRate() override { return 48000; } int getCurrentBitDepth() override { return 32; }
    juce::BigInteger getActiveOutputChannels() const override { return juce::BigInteger(3); }
    juce::BigInteger getActiveInputChannels() const override { return {}; }
    int getOutputLatencyInSamples() override { return 0; } int getInputLatencyInSamples() override { return 0; }
};
}
juce::var AudioEngine::runClipLauncherRegression()
{
    auto report = TriggerEngine::runRegression(); auto* root = report.getDynamicObject(); auto checks = *report["checks"].getArray(); bool passed = static_cast<bool>(report["overallPass"]);
    const auto midiReport = TriggerEngine::runMIDIRegression();
    root->setProperty("midiPreparationError",midiReport["error"]);
    for (const auto& value : *midiReport["checks"].getArray()) checks.add(value);
    passed = passed && static_cast<bool>(midiReport["overallPass"]);
    juce::StringArray arguments;arguments.addTokens(juce::JUCEApplicationBase::getCommandLineParameters(),true);for(auto& arg:arguments)arg=arg.unquoted();const int reportIndex=arguments.indexOf("--report");
    const auto artifactRoot=reportIndex>=0&&reportIndex+1<arguments.size()?juce::File(arguments[reportIndex+1]).getParentDirectory():juce::File::getSpecialLocation(juce::File::tempDirectory);
    const auto stretchReport=TriggerEngine::runStretchRegression(artifactRoot.getChildFile("stretch-prototype"));root->setProperty("stretchPrototype",stretchReport);
    for(const auto& value:*stretchReport["checks"].getArray())checks.add(value);passed=passed&&static_cast<bool>(stretchReport["overallPass"]);
    const auto check = [&](const juce::String& name, bool ok) { auto* item = new juce::DynamicObject(); item->setProperty("name",name); item->setProperty("pass",ok); checks.add(item); passed = passed && ok; };
    LauncherTestDevice device; audioDeviceAboutToStart(&device);
    juce::TemporaryFile source(".wav"), exported(".wav");
    { juce::AudioBuffer<float> buffer(2, 48000); for(int ch=0;ch<2;++ch) for(int i=0;i<48000;++i) buffer.setSample(ch,i,.25f);
      std::unique_ptr<juce::OutputStream> stream=source.getFile().createOutputStream(); juce::WavAudioFormat wav; auto writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(48000).withNumChannels(2).withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint)); if(writer)writer->writeFromAudioSampleBuffer(buffer,0,48000); }
    const auto id=addTrack("launcher-audio-route","audio"); setTrackVolume(id,-6);
    playbackEngine.addClip(source.getFile(),0,1,id,0,-12,0,0,"arrangement-fixture");
    auto* clip=new juce::DynamicObject();clip->setProperty("filePath",source.getFile().getFullPathName());clip->setProperty("name","Launcher");clip->setProperty("offset",0);clip->setProperty("duration",.5);clip->setProperty("volumeDB",0);clip->setProperty("fadeIn",0);clip->setProperty("fadeOut",0);
    auto* slot=new juce::DynamicObject();slot->setProperty("id","slot");slot->setProperty("clip",juce::var(clip));slot->setProperty("mode","loop");slot->setProperty("follow","none");slot->setProperty("followBeats",4);
    auto* doc=new juce::DynamicObject();juce::var document(doc);doc->setProperty("numTracks",1);doc->setProperty("numSlots",1);doc->setProperty("trackIds",juce::Array<juce::var>{id});doc->setProperty("slots",juce::Array<juce::var>{juce::var(juce::Array<juce::var>{juce::var(slot)})});
    const std::atomic<bool> cancelled{false};juce::String error;check("unprepared_grid_is_rejected", !publishClipLauncher({},"invalid",error)); error.clear();auto prepared=TriggerEngine::prepare(document,cancelled,error);
    check("audio_engine_publishes_stable_track_id_route",prepared && publishClipLauncher(prepared,"route",error)); triggerEngine.setQuantize(TriggerQuantizeMode::None);
    juce::AudioBuffer<float> output(2,1024);const auto callback=[&]{output.clear();audioDeviceIOCallbackWithContext(nullptr,0,output.getArrayOfWritePointers(),2,1024,{});};
    setTransportPlaying(true);callback();callback();const float baseline=output.getMagnitude(0,1024);
    triggerEngine.triggerSlot(0,0);callback();callback();const float launched=output.getMagnitude(0,1024);
    root->setProperty("baselinePeak",baseline);root->setProperty("launcherPeak",launched);
    check("real_callback_routes_launcher_through_track_gain_without_doubling",baseline>.001f&&launched>baseline*3.8f&&launched<baseline*4.2f);
    setTrackMute(id,true);callback();check("launcher_obeys_track_mute",output.getMagnitude(0,1024)<.000001f);setTrackMute(id,false);
    const bool rendered=renderProject("master",0,.1,exported.getFile().getFullPathName(),"wav",48000,32,2,false,false,0);
    juce::AudioFormatManager formats;formats.registerBasicFormats();std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(exported.getFile()));juce::AudioBuffer<float> renderedAudio(2,4800);renderedAudio.clear();if(reader)reader->read(&renderedAudio,0,4800,0,true,true);
    check("offline_export_excludes_live_launcher",rendered&&reader&&std::abs(renderedAudio.getMagnitude(0,4800)-baseline)<.002f);reader.reset();
    triggerEngine.stopAll();callback();callback();check("stopping_live_source_returns_real_arrangement",std::abs(output.getMagnitude(0,1024)-baseline)<.002f);
    const auto midi=addTrack("launcher-wrong-destination","instrument"); doc->setProperty("trackIds",juce::Array<juce::var>{midi}); error.clear(); auto invalidGrid=TriggerEngine::prepare(document,cancelled,error); root->setProperty("invalidPrepared",invalidGrid!=nullptr); root->setProperty("invalidError",error); root->setProperty("instrumentType",static_cast<int>(trackMap[midi]->getTrackType()));check("instrument_destinations_rejected",invalidGrid&&!publishClipLauncher(invalidGrid,"invalid",error));
    setTransportPlaying(false);triggerEngine.reset();prepared.reset();playbackEngine.clearAllClips();removeTrack(id);removeTrack(midi);audioDeviceStopped();
    root->setProperty("checks",checks);root->setProperty("overallPass",passed);return report;
}

// Opt-in packaged review only: exercise the real configured engine/stock FX with
// a synthetic 48 kHz device, never opening/registering a physical interface.
juce::var AudioEngine::advanceClipLauncherReview(const juce::File& file, int blocks)
{
    auto* result = new juce::DynamicObject(); juce::var report(result); result->setProperty("success", false);
    if (deviceManager.getCurrentAudioDevice() != nullptr || blocks < 1 || blocks > 256 || !file.hasFileExtension("wav")) return report;
    LauncherTestDevice device; juce::AudioBuffer<float> block(2,1024), captured(2,blocks*1024);
    audioDeviceAboutToStart(&device); setTransportPlaying(true);
    for (int i=0;i<blocks;++i) { block.clear(); float* output[] {block.getWritePointer(0),block.getWritePointer(1)};
        audioDeviceIOCallbackWithContext(nullptr,0,output,2,1024,juce::AudioIODeviceCallbackContext{});
        for(int ch=0;ch<2;++ch)captured.copyFrom(ch,i*1024,block,ch,0,1024); }
    triggerEngine.finishCapture(); setTransportPlaying(false); audioDeviceStopped();
    juce::TemporaryFile staged(file); std::unique_ptr<juce::OutputStream> stream=staged.getFile().createOutputStream(); juce::WavAudioFormat wav;
    auto writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(48000).withNumChannels(2).withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
    const bool written = writer&&writer->writeFromAudioSampleBuffer(captured,0,captured.getNumSamples()); writer.reset();
    result->setProperty("success",written&&staged.overwriteTargetFileWithTemporary());
    result->setProperty("physicalDeviceOpened",deviceManager.getCurrentAudioDevice()!=nullptr); result->setProperty("syntheticCallbacks",blocks);
    result->setProperty("frames",captured.getNumSamples()); result->setProperty("peak",captured.getMagnitude(0,captured.getNumSamples()));
    result->setProperty("capture",triggerEngine.getCapture()); result->setProperty("subjectiveQuality","not_asserted"); return report;
}
