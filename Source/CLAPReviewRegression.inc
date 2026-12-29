// Protocol fixtures run the production wrapper without loading a vendor binary,
// opening an editor, or touching an audio/MIDI device.
#include "TrackProcessor.h"
namespace
{
struct CLAPReviewFixture : CLAPAutomationFixture
{
    clap_plugin_audio_ports_t audioPorts {};
    clap_plugin_note_ports_t notePorts {};
    clap_plugin_render_t render {};
    clap_plugin_state_t state {};
    clap_plugin_tail_t tail {};
    clap_plugin_latency_t latency {};
    CLAPHostContext* hostContext = nullptr;
    bool timingExtensions = false;
    uint32_t tailSamples = 96000, latencySamples = 32;
    int tailQueries = 0;
    uint32_t inputChannels = 2, outputChannels = 2, minimumBlock = 0, maximumBlock = 0;
    uint32_t inputDialect = CLAP_NOTE_DIALECT_MIDI, outputDialect = CLAP_NOTE_DIALECT_MIDI;
    int resets = 0, processes = 0, renderMode = -1;
    bool failSave = false, oversizedSave = false, largeRead = false, echo = false, malformed = false;
    bool portsCorrect = true, disjointAudio = true, validTransport = true;
    bool rejectedBadTime = false, rejectedBadPort = false, rejectedUnknown = false;
    bool processError = false;
    bool instrumentTone = false, heldNote = false;
    std::function<void(const clap_process_t*)> exercise;
    std::vector<std::pair<int, juce::MidiMessage>> receivedMidi;
    static CLAPReviewFixture& self(const clap_plugin_t* p)
    { return static_cast<CLAPReviewFixture&>(fixture(p)); }
    CLAPReviewFixture()
    {
        plugin.get_extension = [](const clap_plugin_t* p, const char* id) -> const void* {
            auto& f = self(p);
            if (std::strcmp(id, CLAP_EXT_PARAMS) == 0) return &f.parameters;
            if (std::strcmp(id, CLAP_EXT_AUDIO_PORTS) == 0) return &f.audioPorts;
            if (std::strcmp(id, CLAP_EXT_NOTE_PORTS) == 0) return &f.notePorts;
            if (std::strcmp(id, CLAP_EXT_RENDER) == 0) return &f.render;
            if (std::strcmp(id, CLAP_EXT_STATE) == 0) return &f.state;
            if (f.timingExtensions && std::strcmp(id, CLAP_EXT_TAIL) == 0) return &f.tail;
            if (f.timingExtensions && std::strcmp(id, CLAP_EXT_LATENCY) == 0) return &f.latency;
            return nullptr;
        };
        audioPorts.count = [](const clap_plugin_t* p, bool input) -> uint32_t {
            return (input ? self(p).inputChannels : self(p).outputChannels) > 0 ? 1u : 0u;
        };
        tail.get = [](const clap_plugin_t* p) { ++self(p).tailQueries; return self(p).tailSamples; };
        latency.get = [](const clap_plugin_t* p) { return self(p).latencySamples; };
        audioPorts.get = [](const clap_plugin_t* p, uint32_t index, bool input, clap_audio_port_info_t* info) {
            if (index != 0) return false;
            *info = {}; info->id = input ? 1u : 2u; info->flags = CLAP_AUDIO_PORT_IS_MAIN;
            info->channel_count = input ? self(p).inputChannels : self(p).outputChannels;
            info->in_place_pair = CLAP_INVALID_ID;
            return info->channel_count != 0;
        };
        notePorts.count = [](const clap_plugin_t* p, bool input) -> uint32_t {
            return (input ? self(p).inputDialect : self(p).outputDialect) != 0 ? 1u : 0u;
        };
        notePorts.get = [](const clap_plugin_t* p, uint32_t index, bool input, clap_note_port_info_t* info) {
            if (index != 0) return false;
            *info = {}; info->id = 9; info->supported_dialects = input ? self(p).inputDialect : self(p).outputDialect;
            info->preferred_dialect = info->supported_dialects;
            return info->supported_dialects != 0;
        };
        plugin.activate = [](const clap_plugin_t* p, double, uint32_t minimum, uint32_t maximum) {
            ++self(p).activations; self(p).minimumBlock = minimum; self(p).maximumBlock = maximum; return true;
        };
        plugin.reset = [](const clap_plugin_t* p) { ++self(p).resets; self(p).heldNote = false; };
        render.has_hard_realtime_requirement = [](const clap_plugin_t*) { return false; };
        render.set = [](const clap_plugin_t* p, clap_plugin_render_mode mode) { self(p).renderMode = mode; return true; };
        state.save = [](const clap_plugin_t* p, const clap_ostream_t* stream) {
            const double value = self(p).gain;
            if (self(p).oversizedSave) { stream->write(stream,&value,64ULL*1024*1024+1); return true; }
            return stream->write(stream, &value, sizeof(value)) == sizeof(value) && !self(p).failSave;
        };
        state.load = [](const clap_plugin_t* p, const clap_istream_t* stream) {
            double value = 0;
            const auto count = stream->read(stream, &value, self(p).largeRead ? (uint64_t(1) << 32) : sizeof(value));
            if (count != sizeof(value) || !std::isfinite(value)) return false;
            self(p).gain = value; return true;
        };
        parameters.flush = [](const clap_plugin_t* p, const clap_input_events_t* input, const clap_output_events_t*) {
            for(uint32_t index=0;index<input->size(input);++index) {
                const auto* header=input->get(input,index);
                if(header->type==CLAP_EVENT_PARAM_VALUE) {
                    const auto& event=*reinterpret_cast<const clap_event_param_value_t*>(header);
                    if(event.param_id==0)self(p).gain=event.value;
                }
            }
        };
        plugin.process = [](const clap_plugin_t* p, const clap_process_t* process) -> clap_process_status {
            auto& f = self(p); ++f.processes; f.receivedMidi.clear();
            f.portsCorrect = f.portsCorrect
                && process->audio_inputs_count == (f.inputChannels ? 1u : 0u)
                && process->audio_outputs_count == (f.outputChannels ? 1u : 0u);
            if (process->audio_inputs_count) f.portsCorrect = f.portsCorrect && process->audio_inputs[0].channel_count == f.inputChannels;
            if (process->audio_outputs_count) f.portsCorrect = f.portsCorrect && process->audio_outputs[0].channel_count == f.outputChannels;
            if (process->audio_inputs_count && process->audio_outputs_count)
                f.disjointAudio = f.disjointAudio && process->audio_inputs[0].data32[0] != process->audio_outputs[0].data32[0];
            f.validTransport = f.validTransport && (!process->transport
                || (process->transport->flags & CLAP_TRANSPORT_HAS_TEMPO) == 0 || process->transport->tempo > 0);
            for (uint32_t i = 0; i < process->in_events->size(process->in_events); ++i) {
                const auto* header = process->in_events->get(process->in_events, i);
                if (header->type == CLAP_EVENT_PARAM_VALUE) {
                    const auto& event = *reinterpret_cast<const clap_event_param_value_t*>(header);
                    if (event.param_id == 0) f.gain = event.value;
                }
                if (header->type == CLAP_EVENT_MIDI) {
                    const auto& event = *reinterpret_cast<const clap_event_midi_t*>(header);
                    f.receivedMidi.emplace_back(static_cast<int>(header->time), juce::MidiMessage(event.data, juce::MidiMessage::getMessageLengthFromFirstByte(event.data[0])));
                    if (f.echo) process->out_events->try_push(process->out_events, header);
                }
            }
            for (uint32_t port = 0; port < process->audio_outputs_count; ++port)
                for (uint32_t channel = 0; channel < process->audio_outputs[port].channel_count; ++channel)
                    for (uint32_t sample = 0; sample < process->frames_count; ++sample) {
                        const float input = process->audio_inputs_count && channel < process->audio_inputs[0].channel_count
                            ? process->audio_inputs[0].data32[channel][sample] : 1.0f;
                        process->audio_outputs[port].data32[channel][sample] = input * static_cast<float>(f.gain);
                    }
            if (f.malformed) {
                clap_event_midi_t event {}; event.header.size = sizeof(event); event.header.type = CLAP_EVENT_MIDI;
                event.data[0] = 0x90; event.data[1] = 60; event.data[2] = 100;
                event.header.time = process->frames_count;
                f.rejectedBadTime = !process->out_events->try_push(process->out_events, &event.header);
                event.header.time = 0; event.port_index = 12;
                f.rejectedBadPort = !process->out_events->try_push(process->out_events, &event.header);
                event.port_index = 0; event.header.type = 65535;
                f.rejectedUnknown = !process->out_events->try_push(process->out_events, &event.header);
            }
            if (f.instrumentTone) {
                uint32_t eventIndex = 0;
                for (uint32_t sample = 0; sample < process->frames_count; ++sample) {
                    while (eventIndex < process->in_events->size(process->in_events)) {
                        const auto* header = process->in_events->get(process->in_events, eventIndex);
                        if (header->time > sample) break;
                        ++eventIndex;
                        if (header->type != CLAP_EVENT_MIDI) continue;
                        const auto& event = *reinterpret_cast<const clap_event_midi_t*>(header);
                        const juce::MidiMessage message(event.data, juce::MidiMessage::getMessageLengthFromFirstByte(event.data[0]));
                        if (message.isNoteOn()) f.heldNote = true;
                        if (message.isNoteOff() || message.isAllSoundOff() || message.isAllNotesOff()) f.heldNote = false;
                    }
                    for (uint32_t port = 0; port < process->audio_outputs_count; ++port)
                        for (uint32_t channel = 0; channel < process->audio_outputs[port].channel_count; ++channel)
                            process->audio_outputs[port].data32[channel][sample] = f.heldNote ? .25f : 0.0f;
                }
            }
            if (f.exercise) f.exercise(process);
            return f.processError ? CLAP_PROCESS_ERROR : CLAP_PROCESS_CONTINUE;
        };
    }
    std::unique_ptr<CLAPPluginInstance> instance()
    {
        auto context = std::make_unique<CLAPHostContext>(); context->plugin = &plugin;
        hostContext = context.get();
        juce::PluginDescription description; description.name = "MIDI CLAP review fixture";
        return std::make_unique<CLAPPluginInstance>(nullptr, &plugin, description, context);
    }
};
}

juce::var runOpenStudioMIDICLAPReview()
{
    juce::Array<juce::var> checks;
    bool pass = true;
    const auto check = [&](const char* name, bool ok) {
        auto* row = new juce::DynamicObject(); row->setProperty("name", name); row->setProperty("pass", ok);
        checks.add(row); pass = pass && ok;
    };
   #if JUCE_MAC
    // Exercise discovery and cache invalidation without loading a vendor module.
    check("mac_clap_bundle_discovery_and_identity", [] {
        const auto root = juce::File::getSpecialLocation(juce::File::tempDirectory)
            .getChildFile("OpenStudio-CLAP-Test-" + juce::Uuid().toString());
        if (::mkdir(root.getFullPathName().toRawUTF8(), 0700) != 0) return false;
        const juce::ScopeGuard cleanup{[&] { root.deleteRecursively(); }};
        const auto bundle = root.getChildFile("Vendor/Test.clap");
        const auto executable = bundle.getChildFile("Contents/MacOS/Inner name");
        const auto info = bundle.getChildFile("Contents/Info.plist");
        const auto setName = [&](const juce::String& name) {
            return info.replaceWithText("<plist version=\"1.0\"><dict><key>CFBundleExecutable</key><string>"
                + name + "</string></dict></plist>");
        };
        if (executable.getParentDirectory().createDirectory().failed() || !executable.replaceWithText("fixture")
            || !executable.getSiblingFile("Nested.clap").replaceWithText("fixture") || !setName("Inner name"))
            return false;
        CLAPPluginFormat format;
        juce::FileSearchPath roots;
        roots.add(root);
        const auto found = format.searchPathsForPlugins(roots, true, false);
        juce::PluginDescription description;
        description.fileOrIdentifier = bundle.getFullPathName();
        description.lastFileModTime = clapModificationTime(bundle, executable);
        return found.size() == 1 && found[0] == description.fileOrIdentifier
            && format.searchPathsForPlugins(roots, false, false).isEmpty()
            && clapBinaryFile(bundle) == executable && format.doesPluginStillExist(description)
            && !format.pluginNeedsRescanning(description)
            && executable.setLastModificationTime(description.lastFileModTime + juce::RelativeTime::seconds(5))
            && format.pluginNeedsRescanning(description)
            && setName("../Info.plist") && !format.doesPluginStillExist(description)
            && setName("Missing") && !format.doesPluginStillExist(description);
    }());
   #endif
    {
        CLAPReviewFixture fixture;
        auto context = std::make_unique<CLAPHostContext>(); context->plugin = &fixture.plugin;
        const auto* host = &context->host;
        const auto* timers = static_cast<const clap_host_timer_support_t*>(host->get_extension(host, CLAP_EXT_TIMER_SUPPORT));
        clap_id timerId = CLAP_INVALID_ID;
        const bool registered = timers && timers->register_timer(host, 1000, &timerId);
        fixture.inputChannels = 65;
        bool rejected = false;
        try { auto instance = std::make_unique<CLAPPluginInstance>(nullptr, &fixture.plugin, juce::PluginDescription(), context); }
        catch (const std::exception&) { rejected = true; }
        // Exercise the host operation a plugin destroy callback may perform,
        // without dereferencing a retired host if ownership was lost.
        bool cleanup = false;
        if (context) { context->stop(); cleanup = registered && timers->unregister_timer(host, timerId); }
        check("invalid_ports_retain_host_for_destroy", rejected && context && cleanup);
    }
    {
        CLAPReviewFixture f; f.inputDialect = f.outputDialect = 0;
        auto p = f.instance(); check("note_capabilities_follow_advertised_ports", !p->acceptsMidi() && !p->producesMidi());
    }
    {
        CLAPReviewFixture f; f.echo = true; auto p = f.instance(); p->prepareToPlay(48000, 64);
        juce::AudioBuffer<float> audio(2, 64); audio.clear(); juce::MidiBuffer midi;
        midi.addEvent(juce::MidiMessage::noteOn(2, 60, 0.8f), 7);
        midi.addEvent(juce::MidiMessage::noteOff(2, 60), 63);
        p->processBlock(audio, midi);
        check("midi_echo_does_not_duplicate_input", midi.getNumEvents() == 2);
        check("midi_offsets_and_channel_preserved", f.receivedMidi.size() == 2 && f.receivedMidi[0].first == 7
            && f.receivedMidi[1].first == 63 && f.receivedMidi[0].second.getChannel() == 2);
        check("activation_accepts_short_render_partitions", f.minimumBlock == 1 && f.maximumBlock == 64);
        check("no_fabricated_zero_tempo", f.validTransport);
        check("non_inplace_audio_ports_are_not_aliased", f.disjointAudio);
        p->reset(); midi.clear(); p->processBlock(audio, midi);
        check("reset_reaches_plugin", f.resets > 0);
        p->releaseResources(); p->setNonRealtime(true); p->prepareToPlay(48000, 64);
        p->processBlock(audio, midi); check("offline_mode_reaches_plugin", f.renderMode == CLAP_RENDER_OFFLINE);
        p->releaseResources(); p->setNonRealtime(false); p->prepareToPlay(48000, 64);
        p->processBlock(audio, midi); check("realtime_mode_restored", f.renderMode == CLAP_RENDER_REALTIME);
        f.malformed = true; p->processBlock(audio, midi);
        check("out_of_block_output_rejected", f.rejectedBadTime);
        check("unrouted_output_port_rejected", f.rejectedBadPort);
        check("unsupported_output_event_rejected", f.rejectedUnknown);
        f.malformed = false; f.processError = true;
        for (int ch = 0; ch < 2; ++ch) juce::FloatVectorOperations::fill(audio.getWritePointer(ch), 1.0f, 64);
        bool failedClosed = false;
        try { p->processBlock(audio, midi); } catch (...) { failedClosed = true; }
        check("process_error_surfaces_to_host", failedClosed);
    }
    for (const auto layout : { std::pair<uint32_t,uint32_t>{0,2}, {1,1}, {2,4}, {0,0} }) {
        CLAPReviewFixture f; f.inputChannels = layout.first; f.outputChannels = layout.second;
        auto p = f.instance(); p->prepareToPlay(48000, 64);
        juce::AudioBuffer<float> audio(juce::jmax(2, static_cast<int>(layout.second)), 64); audio.clear(); juce::MidiBuffer midi;
        p->processBlock(audio, midi);
        const auto name = "declared_audio_layout_" + juce::String(layout.first) + "_" + juce::String(layout.second);
        check(name.toRawUTF8(), f.portsCorrect && p->getTotalNumInputChannels() == static_cast<int>(layout.first)
            && p->getTotalNumOutputChannels() == static_cast<int>(layout.second));
    }
    {
        CLAPReviewFixture f; auto p = f.instance(); juce::MemoryBlock state;
        f.failSave = true; p->getStateInformation(state);
        check("failed_save_does_not_publish_partial_state", state.getSize() == 0);
        f.failSave=false;f.oversizedSave=true;p->getStateInformation(state);
        check("oversized_state_write_rejects_even_if_plugin_reports_success",state.getSize()==0);
        f.oversizedSave=false;p->getParameters()[0]->setValue(.73f);p->getStateInformation(state);
        double saved=0;if(state.getSize()==sizeof(saved))std::memcpy(&saved,state.getData(),sizeof(saved));
        check("save_flushes_pending_host_parameter_before_snapshot",std::abs(saved-.73)<1e-6);
        f.failSave = false; f.largeRead = true; const double restored = 0.65;
        p->setStateInformation(&restored, sizeof(restored));
        check("state_reader_handles_uint64_request_without_truncation", f.gain == restored);
        f.largeRead = false; p->prepareToPlay(48000,64);
        auto* parameter = dynamic_cast<CLAPParameter*>(p->getParameters()[0]);
        const auto referenceGeneration=parameter->getReferenceGeneration();
        parameter->queueValueAtSampleOffset(0.9f, 4);
        p->setStateInformation(&restored, sizeof(restored));
        juce::AudioBuffer<float> audio(2,64); audio.clear(); juce::MidiBuffer midi;
        p->processBlock(audio,midi);
        check("state_restore_retires_pre_restore_automation", f.gain == restored);
        check("ordinary_state_restore_preserves_parameter_identity",parameter->getReferenceGeneration()==referenceGeneration);
    }
    {
        TrackProcessor track; juce::MidiBuffer midi; track.buildMidiBuffer(midi,0,64,48000,false);
        track.enqueueMidiMessage(juce::MidiMessage::noteOn(1,60,0.8f));
        track.buildMidiBuffer(midi,0,64,48000,false);
        for (int i=0; i<2047; ++i) track.enqueueMidiMessage(juce::MidiMessage::noteOn(1,61,0.5f),32);
        const bool overflow = !track.enqueueMidiMessage(juce::MidiMessage::noteOff(1,60));
        track.buildMidiBuffer(midi,0,64,48000,false);
        bool panic=false, note=false;
        for(const auto event:midi) { const auto message=event.getMessage(); panic |= message.isAllSoundOff(); note |= message.isNoteOn(); }
        check("lost_input_noteoff_releases_and_retires_queued_burst", overflow && panic && !note);
    }
    #include "CLAPReviewCoverage.inc"
    auto* report = new juce::DynamicObject(); report->setProperty("checks",checks); report->setProperty("overallPass",pass);
    report->setProperty("vendorPluginsHardwareAndListening","not_asserted");
    return juce::var(report);
}
