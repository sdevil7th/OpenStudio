juce::var TriggerEngine::runMIDIRegression()
{
    auto* root = new juce::DynamicObject(); juce::var report(root); juce::Array<juce::var> checks; bool passed = true;
    const auto check = [&](const juce::String& name, bool ok) { auto* value = new juce::DynamicObject(); value->setProperty("name", name); value->setProperty("pass",ok); checks.add(juce::var(value)); passed = passed && ok; };
    const auto event = [](const juce::String& type, double beat, int value=100) { auto* e = new juce::DynamicObject();e->setProperty("type",type);e->setProperty("timestamp",beat);e->setProperty("channel",2);e->setProperty("note",69);e->setProperty("velocity",value);e->setProperty("controller",64);e->setProperty("value",value);return juce::var(e); };
    const auto makeSlot = [&](const juce::String& id, const juce::String& mode="loop") { auto* s=new juce::DynamicObject(); auto* c=new juce::DynamicObject();c->setProperty("name",id);c->setProperty("duration",.5);c->setProperty("filePath","");s->setProperty("clip",juce::var(c));s->setProperty("id",id);s->setProperty("kind","midi");s->setProperty("lengthBeats",1.0);s->setProperty("mode",mode);s->setProperty("follow","none");s->setProperty("followBeats",4);s->setProperty("beatEvents",juce::Array<juce::var>{event("noteOn",0),event("cc",.1,127),event("pitchBend",.2,10000),event("polyPressure",.3,55),event("noteOff",.5,31)});return juce::var(s); };
    const auto first=makeSlot("midi-loop"), second=makeSlot("midi-shot","oneShot");
    auto* d=new juce::DynamicObject();juce::var doc(d);d->setProperty("numTracks",1);d->setProperty("numSlots",2);d->setProperty("trackIds",juce::Array<juce::var>{"midi"});d->setProperty("slots",juce::Array<juce::var>{juce::var(juce::Array<juce::var>{first,second})});
    const std::atomic<bool> cancelled{false};juce::String error;auto prepared=prepare(doc,cancelled,error);
    check("midi_prepare_and_route_kind",prepared&&error.isEmpty()&&isMIDIRoute(prepared,"midi"));
    if (!prepared) { root->setProperty("error",error);root->setProperty("checks",checks);root->setProperty("overallPass",false);return report; }
    TriggerEngine engine;engine.publish(prepared,"midi");engine.setQuantize(TriggerQuantizeMode::None);
    LauncherMIDIMerger merged;merged.initialise({},{});juce::MidiBuffer output;output.ensureSize(131072);double time=0;
    std::vector<std::pair<juce::int64,juce::MidiMessage>> observed;
    const auto process=[&](int count=512,bool playing=true){output.clear();{Block block(engine,time,count,48000,playing);merged.merge(output,block.midiFor("midi"),block.midiEpoch(),false);for(const auto e:output)observed.emplace_back(static_cast<juce::int64>(std::llround(time*48000))+e.samplePosition,e.getMessage());}time+=count/48000.0;};
    engine.triggerSlot(0,0);for(int i=0;i<48;++i)process();
    bool onset=false,loop=false,release=false,pressure=false;for(const auto& e:observed){onset=onset||(e.first==0&&e.second.isNoteOn()&&e.second.getNoteNumber()==69);loop=loop||(e.first==24000&&e.second.isNoteOn());release=release||(e.first==12000&&e.second.isNoteOff()&&e.second.getVelocity()==31);pressure=pressure||(e.first==7200&&e.second.isAftertouch()&&e.second.getAfterTouchValue()==55);}
    check("midi_absolute_onset_loop_and_release_samples",onset&&loop&&release);check("midi_expressive_channel_messages",pressure);
    engine.stopAll();process();check("midi_stop_retires_keys_and_pedals",!merged.hasLauncher());
    engine.triggerSlot(0,1);process();for(int i=0;i<49;++i)process();check("midi_one_shot_releases",engine.getGridState()["slots"][1]["state"].toString()=="stopped"&&!merged.hasLauncher());
    // A queued scene spans arbitrary callback sizes and a pre-existing tempo map.
    engine.setTempoMarkers(R"([{"time":0.25,"tempo":60}])");engine.setQuantize(TriggerQuantizeMode::Bar);time=.5;process(17);engine.triggerScene(0);observed.clear();
    while(time<3.76)process(127);bool boundary=false;for(const auto& e:observed)boundary=boundary||(e.first==180000&&e.second.isNoteOn());
    check("midi_scene_boundary_across_tempo_map",boundary);
    {
        TriggerEngine phase;phase.publish(prepared,"phase");phase.setQuantize(TriggerQuantizeMode::None);phase.triggerSlot(0,0);
        {Block b(phase,0,6000,48000,true);}phase.setBaseTempo(60);bool keptRelease=false,keptLoop=false;
        {Block b(phase,.125,18000,48000,true);if(const auto* events=b.midiFor("midi"))for(const auto e:*events)keptRelease=keptRelease||(e.getMessage().isNoteOff()&&e.samplePosition==12000);}
        {Block b(phase,.5,18000,48000,true);}{Block b(phase,.875,16,48000,true);if(const auto* events=b.midiFor("midi"))for(const auto e:*events)keptLoop=keptLoop||(e.getMessage().isNoteOn()&&e.samplePosition==0);}
        check("midi_live_tempo_edit_preserves_current_beat_phase",keptRelease&&keptLoop);
    }
    engine.stopAll();process();engine.setQuantize(TriggerQuantizeMode::None);engine.setTempoMarkers("[]");engine.triggerSlot(0,0);process();
    engine.publish(prepared,"replacement");process();check("midi_republication_cleans_previous_owner",!merged.hasLauncher());
    engine.triggerSlot(0,0);process();{juce::SpinLock::ScopedLockType held(engine.lock);Block missed(engine,time,16,48000,true);output.clear();merged.merge(output,missed.midiFor("midi"),missed.midiEpoch(),false);}
    check("midi_failed_lease_cleans_owner",!merged.hasLauncher());time+=16.0/48000;process();
    engine.triggerSlot(0,0);process();process(512,false);check("midi_transport_stop_cleans_owner",!merged.hasLauncher());
    engine.triggerSlot(0,0);process();time+=1;process();check("midi_seek_discontinuity_stops_slot",engine.getGridState()["slots"][0]["state"].toString()=="stopped"&&!merged.hasLauncher());
    LauncherMIDIMerger ownership;ownership.initialise({},{});juce::MidiBuffer ordinary,extra;
    ordinary.addEvent(juce::MidiMessage::noteOn(2,69,static_cast<juce::uint8>(90)),0);ordinary.addEvent(juce::MidiMessage::controllerEvent(2,64,127),0);
    extra.addEvent(juce::MidiMessage::noteOn(2,69,static_cast<juce::uint8>(80)),0);extra.addEvent(juce::MidiMessage::controllerEvent(2,64,127),0);ownership.merge(ordinary,&extra,1,false);
    ordinary.clear();extra.clear();extra.addEvent(juce::MidiMessage::allNotesOff(2),7);ownership.merge(ordinary,&extra,1,false);
    bool foreignOff=false,pedalKept=false;for(const auto e:ordinary){const auto m=e.getMessage();foreignOff=foreignOff||m.isNoteOff()||m.isAllNotesOff();pedalKept=pedalKept||(m.isController()&&m.getControllerNumber()==64&&m.getControllerValue()==127);}
    check("midi_launcher_cleanup_preserves_other_key_and_pedal",!foreignOff&&pedalKept&&!ownership.hasLauncher());
    ordinary.clear();ordinary.addEvent(juce::MidiMessage::noteOff(2,69),0);ordinary.addEvent(juce::MidiMessage::controllerEvent(2,64,0),0);extra.clear();ownership.merge(ordinary,&extra,1,false);
    int offs=0;for(const auto e:ordinary)if(e.getMessage().isNoteOff())++offs;
    check("midi_shared_key_flushes_all_deferred_releases",offs==2&&ownership.total(1,69)==0);
    {
        LauncherMIDIMerger scoped;scoped.initialise({},{});juce::MidiBuffer regular,launched;
        regular.addEvent(juce::MidiMessage::noteOn(2,60,static_cast<juce::uint8>(90)),0);
        launched.addEvent(juce::MidiMessage::noteOn(2,69,static_cast<juce::uint8>(80)),0);launched.addEvent(juce::MidiMessage::controllerEvent(2,64,127),0);scoped.merge(regular,&launched,1,false);
        regular.clear();launched.clear();launched.addEvent(juce::MidiMessage::controllerEvent(2,121,0),5);scoped.merge(regular,&launched,1,false);
        bool keyOff=false,pedalReset=false;for(const auto e:regular){const auto m=e.getMessage();keyOff=keyOff||m.isNoteOff();pedalReset=pedalReset||(m.isController()&&m.getControllerNumber()==64&&m.getControllerValue()==0);}
        check("midi_reset_controllers_preserves_held_keys",!keyOff&&pedalReset&&scoped.total(1,60)==1&&scoped.total(1,69)==1&&scoped.hasLauncher());
        regular.clear();launched.clear();regular.addEvent(juce::MidiMessage::noteOff(2,69),7);scoped.merge(regular,&launched,1,false);
        bool strayOff=false;for(const auto e:regular)strayOff=strayOff||e.getMessage().isNoteOff();
        check("midi_unowned_note_off_preserves_launcher_key",!strayOff&&scoped.total(1,69)==1&&scoped.hasLauncher());
    }
    {
        auto track=std::make_unique<TrackProcessor>();track->prepareToPlay(48000,16);track->prepareLauncherMIDI();
        track->getMIDIVelocityScaleAutomation().setPoints({{0,.5f}});track->getMIDIVelocityScaleAutomation().setMode(AutomationMode::Read);
        juce::MidiBuffer source,received;source.addEvent(juce::MidiMessage::noteOn(2,69,static_cast<juce::uint8>(80)),3);
        track->buildMidiBuffer(received,0,16,48000,true,false,true,&source,1);
        bool scaled=false;for(const auto e:received)if(e.getMessage().isNoteOn())scaled=scaled||(e.getMessage().getVelocity()==40&&e.samplePosition==3);
        check("midi_launcher_obeys_destination_velocity_automation",scaled);
    }
    ordinary.clear();extra.addEvent(juce::MidiMessage::noteOn(2,60,static_cast<juce::uint8>(80)),0);ownership.merge(ordinary,&extra,1,false);ordinary.clear();extra.clear();ownership.merge(ordinary,&extra,1,true);check("midi_suppression_retires_owner",!ownership.hasLauncher());
    ordinary.clear();for(int i=0;i<2050;++i)extra.addEvent(juce::MidiMessage::noteOn(2,i%128,static_cast<juce::uint8>(80)),0);ownership.merge(ordinary,&extra,1,false);check("midi_outstanding_note_limit_cleans_owner",ownership.didOverflow()&&!ownership.hasLauncher());
    auto captureDoc=doc.clone();auto& captureSlot=captureDoc["slots"].getArray()->getReference(0).getArray()->getReference(0);captureSlot.getDynamicObject()->setProperty("lengthBeats",2);
    captureSlot.getDynamicObject()->setProperty("beatEvents",juce::Array<juce::var>{event("noteOn",0),event("cc",.05,127),event("noteOff",.5,31),event("cc",1.5,0)});
    error.clear();auto captureGrid=prepare(captureDoc,cancelled,error);check("midi_capture_source_prepared",captureGrid!=nullptr);if(!captureGrid){root->setProperty("error",error);root->setProperty("checks",checks);root->setProperty("overallPass",false);return report;}TriggerEngine capture;capture.publish(captureGrid,"capture");capture.setQuantize(TriggerQuantizeMode::None);capture.triggerSlot(0,0);
    {Block b(capture,0,19200,48000,true);}capture.startCapture("mid-pedal");{Block b(capture,.4,19200,48000,true);}capture.finishCapture();auto take=capture.getCapture();
    bool chaseOn=false,chaseOff=false,releasePedal=false;if(const auto* events=take["rows"][0]["events"].getArray())for(const auto& e:*events){chaseOn=chaseOn||(e["type"].toString()=="noteOn"&&static_cast<double>(e["timestamp"])==0);chaseOff=chaseOff||(e["type"].toString()=="noteOff"&&static_cast<double>(e["timestamp"])==0&&static_cast<int>(e["releaseVelocity"])==31);releasePedal=releasePedal||(e["type"].toString()=="cc"&&static_cast<int>(e["value"])==0);}
    check("midi_capture_mid_pedal_chases_exact_release",take["rows"].size()==1&&chaseOn&&chaseOff&&releasePedal);
    capture.discardCapture("mid-pedal");capture.startCapture("bad-clock");capture.setBaseTempo(121);{Block b(capture,.8,512,48000,true);}check("midi_capture_live_tempo_edit_is_explicit",capture.getGridState()["captureError"].toString().isNotEmpty()&&capture.getCapture()["error"].toString().isNotEmpty());
    auto malformed=doc.clone();malformed["slots"][0][0].getDynamicObject()->setProperty("mode","toggle");error.clear();check("midi_unsupported_mode_rejected",!prepare(malformed,cancelled,error));
    malformed=doc.clone();malformed["slots"][0][0]["beatEvents"][0].getDynamicObject()->setProperty("channel",17);error.clear();check("midi_invalid_channel_rejected",!prepare(malformed,cancelled,error));
    root->setProperty("checks",checks);root->setProperty("overallPass",passed);return report;
}
