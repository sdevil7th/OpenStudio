    {
        CLAPReviewFixture f; f.timingExtensions = true; auto p = f.instance();
        p->prepareToPlay(48000,64);
        check("clap_declared_tail_uses_prepared_sample_rate",p->getTailLengthSeconds()==2.0);
        const auto* tailHost = static_cast<const clap_host_tail_t*>(f.hostContext->host.get_extension(&f.hostContext->host,CLAP_EXT_TAIL));
        const auto* latencyHost = static_cast<const clap_host_latency_t*>(f.hostContext->host.get_extension(&f.hostContext->host,CLAP_EXT_LATENCY));
        check("clap_host_advertises_tail_and_latency",tailHost&&tailHost->changed&&latencyHost&&latencyHost->changed);
        const int before = f.tailQueries;
        f.tailSamples=24000;
        if(tailHost&&tailHost->changed) {
            std::thread notify([&]{tailHost->changed(&f.hostContext->host);});notify.join();
        }
        check("clap_audio_tail_notice_does_not_query_plugin",f.tailQueries==before);
        f.hostContext->poll(0,false);
        check("clap_tail_notice_refreshes_on_control_thread",p->getTailLengthSeconds()==.5);
        f.tailSamples=static_cast<uint32_t>(INT32_MAX);
        if(tailHost&&tailHost->changed)tailHost->changed(&f.hostContext->host);
        f.hostContext->poll(0,false);
        check("clap_infinite_tail_remains_explicit",std::isinf(p->getTailLengthSeconds()));
        f.tailSamples=48000;f.latencySamples=97;
        f.hostContext->host.request_restart(&f.hostContext->host);
        f.hostContext->poll(0,f.hostContext->restartRequested.exchange(false));
        check("clap_restart_updates_latency_and_tail",p->getLatencySamples()==97&&p->getTailLengthSeconds()==1.0);
        p->prepareToPlay(96000,64);
        check("clap_rate_change_recomputes_tail_seconds",p->getTailLengthSeconds()==.5);
        f.tail.get=nullptr;p->prepareToPlay(48000,64);
        check("clap_incomplete_tail_extension_is_zero",p->getTailLengthSeconds()==0.0);
        f.tail.get=[](const clap_plugin_t* plugin){return CLAPReviewFixture::self(plugin).tailSamples;};
        f.tailSamples=48000;p->prepareToPlay(48000,64);
        TrackProcessor track;const bool inserted=track.addTrackFX(std::move(p),48000,64);
        check("clap_tail_enters_track_export_plan",inserted&&track.getOfflineRenderTailLengthSeconds()==1.0);
        f.tailSamples=static_cast<uint32_t>(INT32_MAX);
        if(tailHost&&tailHost->changed)tailHost->changed(&f.hostContext->host);
        f.hostContext->poll(0,false);
        check("clap_infinite_tail_survives_chain_aggregation",std::isinf(track.getOfflineRenderTailLengthSeconds()));
    }
    {
        CLAPReviewFixture f; auto p = f.instance(); p->prepareToPlay(48000,64);
        juce::AudioBuffer<float> audio(2,64); audio.clear(); juce::MidiBuffer midi; midi.ensureSize(131072);
        midi.addEvent(juce::MidiMessage::noteOn(1,60,.8f),3); p->processBlock(audio,midi);
        check("empty_plugin_output_filters_original_midi",midi.isEmpty());
        bool sysexReceived = false;
        const std::array<uint8_t,5> sysex{0xf0,0x7d,1,2,0xf7};
        f.exercise = [&](const clap_process_t* process) {
            for (uint32_t index=0; index<process->in_events->size(process->in_events); ++index) {
                const auto* header=process->in_events->get(process->in_events,index);
                if(header->type != CLAP_EVENT_MIDI_SYSEX) continue;
                const auto& event=*reinterpret_cast<const clap_event_midi_sysex_t*>(header);
                sysexReceived=event.size==sysex.size() && header->time==9 && std::memcmp(event.buffer,sysex.data(),sysex.size())==0;
                process->out_events->try_push(process->out_events,header);
            }
        };
        midi.addEvent(sysex.data(),static_cast<int>(sysex.size()),9); p->processBlock(audio,midi);
        check("bounded_sysex_copies_input_and_output_at_offset",sysexReceived && midi.getNumEvents()==1
            && (*midi.begin()).samplePosition==9 && (*midi.begin()).numBytes==5);
        f.exercise = {}; f.echo=true; midi.clear();
        midi.addEvent(juce::MidiMessage::programChange(3,17),2);
        midi.addEvent(juce::MidiMessage::midiClock(),3); p->processBlock(audio,midi);
        auto event=midi.begin(); const bool program=event!=midi.end() && (*event).numBytes==2 && (*event).getMessage().getProgramChangeNumber()==17;
        if(event!=midi.end())++event;
        check("short_midi_output_uses_actual_message_lengths",program && event!=midi.end() && (*event).numBytes==1);
        midi.clear(); midi.addEvent(juce::MidiMessage::noteOn(1,60,.8f),64); p->processBlock(audio,midi);
        check("out_of_block_input_is_not_pulled_early", f.receivedMidi.empty() && midi.isEmpty());
        midi.clear();
        for(int index=0;index<4097;++index)midi.addEvent(juce::MidiMessage::noteOn(1,60,.8f),0);
        p->processBlock(audio,midi);
        bool onlyCleanup=f.receivedMidi.size()==64;
        for(const auto& received:f.receivedMidi)onlyCleanup=onlyCleanup && received.second.isController() && !received.second.isNoteOn();
        check("clap_input_overflow_retires_burst_and_releases_channels",onlyCleanup);
        midi.clear();midi.addEvent(juce::MidiMessage::noteOn(1,60,.8f),4);p->processBlock(audio,midi);
        check("clap_input_resumes_after_overflow",f.receivedMidi.size()==1 && f.receivedMidi[0].first==4 && f.receivedMidi[0].second.isNoteOn());
        f.echo=false; bool rejectedOverflow=false;
        f.exercise=[&](const clap_process_t* process) {
            clap_event_midi_t out{};out.header.size=sizeof(out);out.header.type=CLAP_EVENT_MIDI;out.data[0]=0x90;out.data[1]=60;out.data[2]=100;
            for(int index=0;index<7000;++index)rejectedOverflow=!process->out_events->try_push(process->out_events,&out.header)||rejectedOverflow;
        };
        midi.clear();p->processBlock(audio,midi);
        bool outputClean=midi.getNumEvents()==64;
        for(const auto out:midi)outputClean=outputClean&&out.getMessage().isController();
        check("clap_output_overflow_reports_backpressure_and_panic",rejectedOverflow&&outputClean);
        const int beforeReset=f.resets; f.exercise={};midi.clear();p->processBlock(audio,midi);
        check("clap_output_overflow_resets_before_resuming",f.resets==beforeReset+1);
        f.render.has_hard_realtime_requirement=[](const clap_plugin_t*){return true;};
        p->releaseResources();p->setNonRealtime(true);bool refused=false;
        try{p->prepareToPlay(48000,64);}catch(...){refused=true;}
        check("hard_realtime_plugin_rejects_offline_preparation",refused);
        p->setNonRealtime(false);p->prepareToPlay(48000,64);
        check("realtime_preparation_recovers_after_offline_rejection",f.renderMode==CLAP_RENDER_REALTIME);
        p->releaseResources();f.outputChannels=4;refused=false;
        p->prepareToPlay(48000,64);
        try{p->processBlock(audio,midi);}catch(...){refused=true;}
        check("changed_audio_topology_is_contained_and_requires_reload",refused);
    }
    {
        CLAPReviewFixture f;f.inputDialect=CLAP_NOTE_DIALECT_CLAP;auto p=f.instance();
        check("native_note_only_input_is_not_misreported_as_midi",!p->acceptsMidi());
    }
    for (double rate : {44100.0,48000.0,96000.0}) {
        const auto renderSequence=[&](bool offline,const std::vector<int>& partitions) {
            CLAPReviewFixture f; f.inputChannels=0; f.instrumentTone=true;
            auto p=f.instance();p->setNonRealtime(offline);p->prepareToPlay(rate,64);p->reset();
            TrackProcessor track; TrackProcessor::ScheduledMIDIClip clip;clip.startTime=0;clip.duration=128/rate;
            clip.events={{10/rate,juce::MidiMessage::noteOn(2,60,.8f)},{60/rate,juce::MidiMessage::noteOff(2,60)},
                {77/rate,juce::MidiMessage::noteOn(2,64,.8f)},{110/rate,juce::MidiMessage::noteOff(2,64)}};
            track.setScheduledMIDIClips({clip});juce::MidiBuffer midi;midi.ensureSize(131072);
            std::vector<float> result;int position=0;
            for(int count:partitions) {
                juce::AudioBuffer<float> audio(2,count);audio.clear();
                track.buildMidiBuffer(midi,position/rate,count,rate,true);p->processBlock(audio,midi);
                result.insert(result.end(),audio.getReadPointer(0),audio.getReadPointer(0)+count);position+=count;
            }
            return result;
        };
        const auto live=renderSequence(false,{64,64}),offline=renderSequence(true,{17,31,9,1,64,6});
        bool correct=live.size()==128&&live==offline;
        for(size_t frame=0;frame<live.size();++frame)correct=correct&&live[frame]==((frame>=10&&frame<60)||(frame>=77&&frame<110)? .25f:0.0f);
        const auto name="midi_sample_edges_and_offline_partition_parity_"+juce::String(rate,0);
        check(name.toRawUTF8(),correct);
    }
    {
        TrackProcessor track;juce::MidiBuffer midi;
        track.enqueueMidiMessage(juce::MidiMessage::noteOn(1,60,.8f),31);track.queueAllNotesOff(false);
        track.enqueueMidiMessage(juce::MidiMessage::noteOn(1,64,.8f),0);track.buildMidiBuffer(midi,0,64,48000,false);
        bool oldNote=false,newNote=false,panicBefore=true;
        for(const auto event:midi){const auto message=event.getMessage();if(message.isAllSoundOff()&&newNote)panicBefore=false;
            if(message.isNoteOn()){oldNote=oldNote||message.getNoteNumber()==60;newNote=newNote||message.getNoteNumber()==64;}}
        check("reset_retires_stale_input_but_preserves_new_same_sample_note",!oldNote&&newNote&&panicBefore);
    }
    {
        TrackProcessor track; juce::MidiBuffer midi;
        track.enqueueMidiMessage(juce::MidiMessage::noteOn(1,60,.8f),0);
        track.buildMidiBuffer(midi,0,64,48000,true,false,false);
        bool leaked=false;for(const auto event:midi)leaked=leaked||event.getMessage().isNoteOn();
        check("offline_scheduler_excludes_live_queue",!leaked);
        TrackProcessor::ScheduledMIDIClip clip;clip.startTime=0;clip.duration=1;
        clip.events={{(64.0-.25)/48000,juce::MidiMessage::noteOn(1,60,.8f)},{80.0/48000,juce::MidiMessage::noteOff(1,60)}};
        track.setScheduledMIDIClips({clip}); track.queueAllNotesOff(true);
        track.buildMidiBuffer(midi,64.0/48000,64,48000,true,false,false);
        int ons=0;for(const auto event:midi)if(event.getMessage().isNoteOn())++ons;
        check("seek_at_quantized_sample_does_not_duplicate_chased_note",ons==1);
    }
    {
        struct PlayHead final:juce::AudioPlayHead {
            juce::Optional<PositionInfo> getPosition() const override {
                PositionInfo info;info.setTimeInSeconds(5);info.setPpqPosition(10);info.setBpm(120);
                info.setTimeSignature(TimeSignature{4,4});info.setPpqPositionOfLastBarStart(8);info.setBarCount(2);
                info.setLoopPoints(LoopPoints{8,16});info.setIsPlaying(true);info.setIsLooping(true);return info;
            }
        } playhead;
        CLAPReviewFixture f;auto p=f.instance();p->setPlayHead(&playhead);p->prepareToPlay(48000,64);
        bool transportCorrect=false;
        f.exercise=[&](const clap_process_t* process){const auto& t=*process->transport;
            transportCorrect=t.tempo==120&&t.song_pos_seconds==5*CLAP_SECTIME_FACTOR
                &&t.song_pos_beats==10*CLAP_BEATTIME_FACTOR&&t.bar_start==8*CLAP_BEATTIME_FACTOR
                &&t.bar_number==2&&t.tsig_num==4&&t.tsig_denom==4&&t.loop_start_beats==8*CLAP_BEATTIME_FACTOR
                &&t.loop_end_beats==16*CLAP_BEATTIME_FACTOR&&(t.flags&CLAP_TRANSPORT_IS_PLAYING)!=0;};
        juce::AudioBuffer<float> audio(2,64);audio.clear();juce::MidiBuffer midi;p->processBlock(audio,midi);
        check("transport_preserves_available_position_meter_bar_and_beat_loop",transportCorrect);
    }
