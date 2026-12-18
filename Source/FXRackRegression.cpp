#include "AudioEngine.h"
#include "FXRack.h"
#include "PluginStateValidation.h"
#include "TrackProcessor.h"
#include <cmath>

juce::var OpenStudioFXRack::regression()
{
    auto* report=new juce::DynamicObject();juce::Array<juce::var> checks;bool passed=true;
    const auto check=[&](const char* name,bool ok){auto* row=new juce::DynamicObject();row->setProperty("name",name);row->setProperty("pass",ok);checks.add(row);passed=passed&&ok;};
    auto rack=std::make_unique<OpenStudioFXRack>();rack->setRateAndBufferSizeDetails(48000,512);rack->prepareToPlay(48000,512);
    const auto read=[&]{juce::MemoryBlock bytes;rack->getStateInformation(bytes);return juce::JSON::parse(juce::String::fromUTF8(static_cast<const char*>(bytes.getData()),static_cast<int>(bytes.getSize())));};
    const auto load=[&](const juce::var& doc){const auto text=juce::JSON::toString(doc,true);return rack->restore(text.toRawUTF8(),static_cast<int>(text.getNumBytesAsUTF8()));};
    const auto node=[](const char* id,const char* kind="serial",const char* name="OpenStudio Gain Phase"){auto v=juce::JSON::parse(R"({"id":"","name":"Node","kind":"serial","gainDb":0,"pan":0,"bypass":false,"keyLow":0,"keyHigh":127,"velocityLow":1,"velocityHigh":127,"channel":0,"children":[],"controls":{}})");v.getDynamicObject()->setProperty("id",id);v.getDynamicObject()->setProperty("kind",kind);v.getDynamicObject()->setProperty("device",name);return v;};
    auto doc=read();juce::AudioBuffer<float> audio(2,512);juce::MidiBuffer midi;
    const auto fill=[&]{for(int ch=0;ch<2;++ch)for(int i=0;i<audio.getNumSamples();++i)audio.setSample(ch,i,.1f);};
    fill();rack->processBlock(audio,midi);check("empty_serial_is_unity",std::abs(audio.getSample(0,300)-.1f)<1e-6f);
    auto parallel=node("parallel","parallel"),a=node("a"),b=node("b");a.getDynamicObject()->setProperty("gainDb",-6.020599913);b.getDynamicObject()->setProperty("gainDb",-6.020599913);
    parallel.getDynamicObject()->setProperty("children",juce::Array<juce::var>{a,b});doc.getDynamicObject()->setProperty("root",parallel);check("parallel_graph_accepted",load(doc));fill();rack->processBlock(audio,midi);check("parallel_sum_uses_branch_gains",std::abs(audio.getSample(0,300)-.1f)<1e-5f);
    auto serial=node("serial");serial.getDynamicObject()->setProperty("children",juce::Array<juce::var>{a,b});doc.getDynamicObject()->setProperty("root",serial);check("serial_graph_accepted",load(doc));fill();rack->processBlock(audio,midi);check("serial_gain_product",std::abs(audio.getSample(0,300)-.025f)<1e-5f);
    auto* mapping=new juce::DynamicObject();mapping->setProperty("nodeId","a");mapping->setProperty("control","gainDb");mapping->setProperty("macro",0);mapping->setProperty("min",-60);mapping->setProperty("max",0);mapping->setProperty("curve",1);doc.getDynamicObject()->setProperty("mappings",juce::Array<juce::var>{juce::var(mapping)});check("macro_mapping_accepted",load(doc));
    rack->getParameters()[0]->setValue(1);fill();rack->processBlock(audio,midi);fill();rack->processBlock(audio,midi);check("macro_drives_compiled_target",std::abs(audio.getSample(0,300)-.05f)<1e-5f);
    juce::MemoryBlock saved;rack->getStateInformation(saved);rack->prepareToPlay(96000,1024);check("prepare_preserves_live_macro_value",rack->getParameters()[0]->getValue()==1);check("state_round_trip",rack->restore(saved.getData(),static_cast<int>(saved.getSize()))&&read()["macros"][0]["value"]==juce::var(1.0f));
    auto invalid=doc.clone();invalid["root"]["children"].getArray()->getReference(1).getDynamicObject()->setProperty("id","a");check("duplicate_identity_rejected_without_replacing_graph",!load(invalid)&&read()["root"]["id"].toString()=="serial");
    invalid=doc.clone();invalid["mappings"].getArray()->add(invalid["mappings"][0].clone());check("duplicate_macro_target_rejected",!load(invalid));
    invalid=doc.clone();invalid["mappings"].getArray()->getReference(0).getDynamicObject()->setProperty("nodeId","missing");check("orphan_macro_target_rejected",!load(invalid));
    invalid=doc.clone();invalid.getDynamicObject()->setProperty("version",2);check("future_state_version_rejected",!load(invalid));
    doc.getDynamicObject()->setProperty("mappings",juce::Array<juce::var>());auto synth=node("synth","device","OpenStudio Basic Synth");synth.getDynamicObject()->setProperty("keyHigh",60);synth.getDynamicObject()->setProperty("velocityHigh",63);doc.getDynamicObject()->setProperty("root",synth);check("instrument_layer_accepted",load(doc)&&rack->containsInstrument());
    audio.clear();midi.addEvent(juce::MidiMessage::noteOn(1,72,(juce::uint8)40),0);rack->processBlock(audio,midi);check("key_split_rejects_outside_note",audio.getMagnitude(0,512)<1e-8f);rack->reset();midi.clear();audio.clear();midi.addEvent(juce::MidiMessage::noteOn(1,60,(juce::uint8)100),0);rack->processBlock(audio,midi);check("velocity_split_rejects_outside_note",audio.getMagnitude(0,512)<1e-8f);
    rack->reset();midi.clear();audio.clear();midi.addEvent(juce::MidiMessage::noteOn(1,60,(juce::uint8)40),127);rack->processBlock(audio,midi);check("accepted_layer_note_starts_at_sample_offset",audio.getMagnitude(0,127)<1e-8f&&audio.getMagnitude(128,384)>1e-5f);check("child_midi_not_duplicated_downstream",midi.getNumEvents()==1);
    midi.clear();midi.addEvent(juce::MidiMessage::noteOff(1,60),0);for(int i=0;i<100;++i){audio.clear();rack->processBlock(audio,midi);midi.clear();}check("accepted_note_release_reaches_instrument",audio.getMagnitude(0,512)<1e-7f);
    doc["root"].getDynamicObject()->setProperty("channel",2);check("channel_split_accepted",load(doc));midi.clear();midi.addEvent(juce::MidiMessage::noteOn(1,60,(juce::uint8)40),0);audio.clear();rack->processBlock(audio,midi);check("channel_split_rejects_other_channel",audio.getMagnitude(0,512)<1e-8f);
    // A latent saturator and an identity branch must share one reported delay.
    auto sat=node("sat","device","OpenStudio Saturator"),dry=node("dry");sat["controls"].getDynamicObject()->setProperty("mix",0);parallel=node("parallel","parallel");parallel.getDynamicObject()->setProperty("children",juce::Array<juce::var>{sat,dry});doc.getDynamicObject()->setProperty("root",parallel);check("latent_parallel_graph_accepted",load(doc));const int latency=rack->getLatencySamples();check("parallel_reports_maximum_child_latency",latency>0&&latency<512);
    audio.clear();midi.clear();audio.setSample(0,0,.1f);audio.setSample(1,0,.1f);rack->processBlock(audio,midi);check("parallel_latency_compensation_aligns_dry_impulse",audio.getMagnitude(0,latency)<1e-7f&&audio.getMagnitude(latency,1)>.15f);
    auto track=std::make_unique<TrackProcessor>();track->setTrackType(TrackType::Instrument);track->prepareToPlay(48000,512);doc.getDynamicObject()->setProperty("root",synth);auto mounted=std::make_unique<OpenStudioFXRack>();const auto json=juce::JSON::toString(doc,true);const bool restored=mounted->restore(json.toRawUTF8(),static_cast<int>(json.getNumBytesAsUTF8()));check("rack_mounts_as_builtin_track_fx",restored&&track->addTrackFX(std::move(mounted),48000,512));audio.clear();midi.clear();midi.addEvent(juce::MidiMessage::noteOn(1,72,(juce::uint8)100),0);track->processBlock(audio,midi);check("rack_instrument_suppresses_fallback_synth",audio.getMagnitude(0,512)<1e-8f);
    report->setProperty("checks",checks);report->setProperty("overallPass",passed);report->setProperty("catalog",catalog());report->setProperty("subjectiveAudioQuality","not_asserted");return report;
}

juce::var runFXRackHostRegression(const juce::File& fixture)
{
    auto* report=new juce::DynamicObject();juce::Array<juce::var> checks;bool passed=true;
    const auto check=[&](const char* name,bool ok){auto* row=new juce::DynamicObject();row->setProperty("name",name);row->setProperty("pass",ok);checks.add(row);passed=passed&&ok;};
    auto engine=std::make_unique<AudioEngine>(AudioEngine::DeviceStartup::offline);const auto track=engine->addTrack("rack-host","instrument");
    check("host_factory_adds_rack",engine->addTrackBuiltInFX(track,"OpenStudio FX Rack",false));const auto slots=engine->getTrackFX(track);auto* a=new juce::DynamicObject();juce::var address(a);a->setProperty("trackId",track);a->setProperty("chain","track");a->setProperty("fxIndex",0);a->setProperty("instanceId",slots[0]["instanceId"]);
    const auto call=[&](const char* op,const juce::var& payload=juce::var()){return engine->fxRackOperation(address,op,payload);};
    auto parameters=call("parameters");check("eight_stable_automatable_host_parameters",static_cast<bool>(parameters["success"])&&parameters["parameters"].getArray()->size()==8&&parameters["parameters"][0]["hostParamId"].toString()=="macro1");
    const auto frontend=fixture.existsAsFile()?juce::JSON::parse(fixture):juce::var();
    juce::MemoryBlock initial;initial.fromBase64Encoding(call("read")["state"].toString());auto document=juce::JSON::parse(juce::String::fromUTF8(static_cast<const char*>(initial.getData()),static_cast<int>(initial.getSize())));if(!document.isObject()){check("host_initial_state_readable",false);report->setProperty("overallPass",false);return report;}
    if(fixture.existsAsFile()){
        document=frontend["document"].clone();
        const auto frontendWire = frontend["wire"].toString();
        if (frontendWire.isNotEmpty())
        {
            juce::MemoryBlock decoded;
            check("frontend_wire_matches_juce_and_canonical_utf8",
                  PluginStateValidation::decode(frontendWire, decoded)
                  && decoded.toString() == frontend["wireJSON"].toString()
                  && decoded.toBase64Encoding() == frontendWire);
            check("frontend_tree_and_unicode_wire_accepted_by_host", static_cast<bool>(call("apply", frontendWire)["success"]));
        }
        else
        {
            const auto json = juce::JSON::toString(document, true);
            const juce::MemoryBlock bytes(json.toRawUTF8(), json.getNumBytesAsUTF8());
            check("legacy_frontend_tree_accepted_by_host", static_cast<bool>(call("apply", bytes.toBase64Encoding())["success"]));
        }
        bool catalogParity=true;const auto catalog=OpenStudioFXRack::catalog();if(!frontend["catalog"].isArray()||frontend["catalog"].getArray()->size()!=catalog.getArray()->size())catalogParity=false;
        else for(int i=0;i<catalog.getArray()->size();++i){const auto native=catalog[i],ui=frontend["catalog"][i];catalogParity=catalogParity&&native["name"]==ui["name"]&&native["instrument"]==ui["instrument"]&&native["controls"].getArray()->size()==ui["controls"].getArray()->size();for(int k=0;k<native["controls"].getArray()->size()&&catalogParity;++k){const auto n=native["controls"][k],u=ui["controls"][k];catalogParity=catalogParity&&n["id"]==u["id"];for(const auto* field:{"min","max","initial"})catalogParity=catalogParity&&std::abs(static_cast<double>(n[field])-static_cast<double>(u[field]))<.0001;}}
        check("frontend_catalog_ranges_and_defaults_match_native",catalogParity);
    }
    auto* m=new juce::DynamicObject();juce::var macroPayload(m);m->setProperty("macro",0);m->setProperty("value",.3);check("native_identity_macro_write",static_cast<bool>(call("macro",macroPayload)["success"])&&std::abs(static_cast<double>(call("values")["values"][0])-.3)<1e-6);
    engine->addTrackBuiltInFX(track,"OpenStudio Gain Phase",false);engine->reorderTrackFX(track,0,1);m->setProperty("value",.6);check("native_write_follows_instance_after_reorder",static_cast<bool>(call("macro",macroPayload)["success"])&&static_cast<int>(call("read")["index"])==1);
    const bool storedA=engine->storePluginABState(track,1,false,"a");m->setProperty("value",.2);call("macro",macroPayload);const bool storedB=engine->storePluginABState(track,1,false,"b");
    check("rack_ab_recall_restores_macro_a",storedA&&storedB&&engine->loadPluginABState(track,1,false,"a")&&std::abs(static_cast<double>(call("values")["values"][0])-.6)<1e-6);
    check("rack_ab_recall_restores_macro_b",engine->loadPluginABState(track,1,false,"b")&&std::abs(static_cast<double>(call("values")["values"][0])-.2)<1e-6);
    const auto saved=engine->getPluginState(track,1,false);check("ordinary_plugin_state_preserves_rack_document",saved.isNotEmpty()&&engine->setPluginState(track,1,false,saved));
    engine->setTransportPlaying(true);check("native_rejects_structural_change_during_playback",!static_cast<bool>(call("apply",saved)["success"]));m->setProperty("value",.4);check("native_macros_remain_live_during_playback",static_cast<bool>(call("macro",macroPayload)["success"]));engine->setTransportPlaying(false);
    auto wrong=address.clone();wrong.getDynamicObject()->setProperty("instanceId","retired");check("native_rejects_replaced_instance",!static_cast<bool>(engine->fxRackOperation(wrong,"macro",macroPayload)["success"]));
    engine->removeTrackFX(track,1);check("native_rejects_deleted_instance",!static_cast<bool>(call("macro",macroPayload)["success"]));
    check("master_rack_uses_existing_stage_state",engine->addMasterBuiltInFX("OpenStudio FX Rack")&&engine->getFXStageState("master").isArray());const auto master=engine->getMasterFX();a->setProperty("trackId","master");a->setProperty("chain","master");a->setProperty("fxIndex",0);a->setProperty("instanceId",master[0]["instanceId"]);const auto masterState=call("read")["state"].toString();check("master_rack_state_round_trip",masterState.isNotEmpty()&&static_cast<bool>(call("apply",masterState)["success"]));
    if(fixture.existsAsFile()){const auto json=juce::JSON::toString(document,true);juce::MemoryBlock bytes(json.toRawUTF8(),json.getNumBytesAsUTF8());check("master_rejects_instrument_children",!static_cast<bool>(call("apply",bytes.toBase64Encoding())["success"]));}
    // Render a constant source through a rack gain, then recall/export it again.
    const auto audioTrack=engine->addTrack("rack-render","audio");engine->addTrackBuiltInFX(audioTrack,"OpenStudio FX Rack",false);const auto fx=engine->getTrackFX(audioTrack);a->setProperty("trackId",audioTrack);a->setProperty("chain","track");a->setProperty("fxIndex",0);a->setProperty("instanceId",fx[0]["instanceId"]);juce::MemoryBlock raw;raw.fromBase64Encoding(call("read")["state"].toString());auto gain=juce::JSON::parse(juce::String::fromUTF8(static_cast<const char*>(raw.getData()),static_cast<int>(raw.getSize())));if(!gain["root"].isObject()){check("audio_rack_state_readable",false);report->setProperty("overallPass",false);return report;}gain["root"].getDynamicObject()->setProperty("gainDb",-6.020599913);const auto gainJSON=juce::JSON::toString(gain,true);juce::MemoryBlock gainBytes(gainJSON.toRawUTF8(),gainJSON.getNumBytesAsUTF8());check("render_rack_configuration_accepted",static_cast<bool>(call("apply",gainBytes.toBase64Encoding())["success"]));
    juce::TemporaryFile source(".wav"),exported(".wav");{juce::AudioBuffer<float> buffer(2,4410);for(int ch=0;ch<2;++ch)for(int i=0;i<4410;++i)buffer.setSample(ch,i,.1f);juce::WavAudioFormat wav;std::unique_ptr<juce::OutputStream> stream=source.getFile().createOutputStream();auto writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(44100).withNumChannels(2).withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));if(writer)writer->writeFromAudioSampleBuffer(buffer,0,4410);}
    engine->getPlaybackEngine().addClip(source.getFile(),0,.1,audioTrack,0,0,0,0,"rack-render");const bool rendered=engine->renderProject("master",0,.1,exported.getFile().getFullPathName(),"wav",44100,32,2,false,false,0);juce::AudioFormatManager formats;formats.registerBasicFormats();std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(exported.getFile()));juce::AudioBuffer<float> output(2,4410);output.clear();if(reader)reader->read(&output,0,4410,0,true,true);check("offline_render_uses_rack_audio_graph",rendered&&reader&&output.getMagnitude(0,4410)>.02f&&output.getMagnitude(0,4410)<.06f);
    reader.reset();engine->getPlaybackEngine().clearAllClips();engine->removeTrack(track);engine->removeTrack(audioTrack);engine.reset();report->setProperty("checks",checks);report->setProperty("overallPass",passed);return report;
}
