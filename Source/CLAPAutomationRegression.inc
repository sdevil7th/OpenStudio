namespace
{
struct CLAPAutomationFixture
{
    clap_plugin_t plugin {};
    clap_plugin_params_t parameters {};
    clap_plugin_timer_support_t timers {};
    clap_plugin_audio_ports_t audioPorts {};
    double gain = 0.2, choice = 0, extra = 0;
    int topology = 0, activations = 0, deactivations = 0;
    bool renamed = false;
    int phase = 0, received = 0;
    bool validHostEvents = true, allowTimedEvents = false;
    std::array<std::pair<uint32_t, double>, 256> hostPoints {};
    size_t hostPointCount = 0;
    int timerCalls = 0, mainThreadCalls = 0;
    clap_id lastTimerId = CLAP_INVALID_ID;

    static CLAPAutomationFixture& fixture(const clap_plugin_t* p)
    { return *static_cast<CLAPAutomationFixture*>(p->plugin_data); }
    void emit(const clap_output_events_t* out)
    {
        if (phase == 0) return;
        if (phase == 4)
        {
            for (int point = 0; point < 3; ++point)
            {
                clap_event_param_value_t event {};
                event.header.size = sizeof(event); event.header.type = CLAP_EVENT_PARAM_VALUE;
                event.header.time = static_cast<uint32_t>(point == 0 ? 2 : point == 1 ? 17 : 49);
                event.note_id = -1; event.port_index = -1; event.channel = -1; event.key = -1;
                event.param_id = 3; event.value = point == 0 ? .2 : point == 1 ? .8 : .3;
                out->try_push(out, &event.header);
            }
            phase = 0;
            return;
        }
        if (phase == 1 || phase == 2)
        {
            clap_event_param_gesture_t event {};
            event.header.size = sizeof(event);
            event.header.type = static_cast<uint16_t>(phase == 1 ? CLAP_EVENT_PARAM_GESTURE_BEGIN : CLAP_EVENT_PARAM_GESTURE_END);
            event.param_id = 0;
            out->try_push(out, &event.header);
        }
        if (phase != 2)
        {
            clap_event_param_value_t event {};
            event.header.size = sizeof(event);
            event.header.type = CLAP_EVENT_PARAM_VALUE;
            event.header.flags = phase == 3 ? CLAP_EVENT_DONT_RECORD : 0;
            event.note_id = -1; event.port_index = -1; event.channel = -1; event.key = -1;
            event.param_id = 0;
            event.value = gain;
            out->try_push(out, &event.header);
        }
        phase = 0;
    }
    CLAPAutomationFixture()
    {
        plugin.plugin_data = this;
        plugin.destroy = [](const clap_plugin_t*) {};
        plugin.activate = [](const clap_plugin_t* p, double, uint32_t, uint32_t) { ++fixture(p).activations; return true; };
        plugin.deactivate = [](const clap_plugin_t* p) { ++fixture(p).deactivations; };
        plugin.start_processing = [](const clap_plugin_t*) { return true; };
        plugin.stop_processing = [](const clap_plugin_t*) {};
        plugin.reset = [](const clap_plugin_t*) {};
        plugin.on_main_thread = [](const clap_plugin_t* p) { ++fixture(p).mainThreadCalls; };
        plugin.get_extension = [](const clap_plugin_t* p, const char* id) -> const void*
        {
            if (std::strcmp(id, CLAP_EXT_PARAMS) == 0) return &fixture(p).parameters;
            if (std::strcmp(id, CLAP_EXT_TIMER_SUPPORT) == 0) return &fixture(p).timers;
            if (std::strcmp(id, CLAP_EXT_AUDIO_PORTS) == 0) return &fixture(p).audioPorts;
            return nullptr;
        };
        audioPorts.count = [](const clap_plugin_t*, bool) -> uint32_t { return 1; };
        audioPorts.get = [](const clap_plugin_t*, uint32_t index, bool, clap_audio_port_info_t* info) {
            *info = {}; info->channel_count = 2; info->in_place_pair = CLAP_INVALID_ID; return index == 0;
        };
        timers.on_timer = [](const clap_plugin_t* p, clap_id id) {
            ++fixture(p).timerCalls;
            fixture(p).lastTimerId = id;
        };
        plugin.process = [](const clap_plugin_t* p, const clap_process_t* process) -> clap_process_status
        {
            auto& f = fixture(p);
            uint32_t nextEvent = 0;
            for (uint32_t sample = 0; sample < process->frames_count; ++sample)
            {
                while (nextEvent < process->in_events->size(process->in_events))
                {
                    const auto* header = process->in_events->get(process->in_events, nextEvent);
                    if (header->time > sample) break;
                    ++nextEvent;
                    if (header->type != CLAP_EVENT_PARAM_VALUE) continue;
                const auto& event = *reinterpret_cast<const clap_event_param_value_t*>(header);
                f.validHostEvents = f.validHostEvents && (f.allowTimedEvents || header->time == 0) && header->space_id == CLAP_CORE_EVENT_SPACE_ID
                    && event.note_id == -1 && event.port_index == -1 && event.channel == -1 && event.key == -1;
                if (event.param_id == 0) f.gain = event.value;
                if (event.param_id == 1) f.choice = event.value;
                if (event.param_id == 3) f.extra = event.value;
                if (event.param_id == 3 && f.hostPointCount < f.hostPoints.size()) f.hostPoints[f.hostPointCount++] = { header->time, event.value };
                ++f.received;
                }
                for (uint32_t channel = 0; channel < process->audio_outputs[0].channel_count; ++channel)
                    process->audio_outputs[0].data32[channel][sample] = process->audio_inputs[0].data32[channel][sample]
                        * static_cast<float>(f.topology ? f.extra : f.gain);
            }
            f.emit(process->out_events);
            return CLAP_PROCESS_CONTINUE;
        };
        parameters.count = [](const clap_plugin_t*) -> uint32_t { return 3; };
        parameters.get_info = [](const clap_plugin_t* p, uint32_t index, clap_param_info_t* info)
        {
            if (index > 2) return false;
            *info = {};
            const auto id = fixture(p).topology ? index == 0 ? 1u : index == 1 ? 3u : 2u : index;
            info->id = id;
            info->flags = id == 2 ? CLAP_PARAM_IS_READONLY : CLAP_PARAM_IS_AUTOMATABLE;
            if (id == 1) info->flags |= CLAP_PARAM_IS_STEPPED;
            info->min_value = 0;
            info->max_value = id == 1 ? 3 : 1;
            info->default_value = id == 0 ? 0.2 : 0;
            juce::String(id == 0 ? "Gain" : id == 1 ? fixture(p).renamed ? "Renamed Choice" : "Choice" : id == 3 ? "Extra" : "Meter").copyToUTF8(info->name, sizeof(info->name));
            return true;
        };
        parameters.get_value = [](const clap_plugin_t* p, clap_id id, double* value)
        { *value = id == 0 ? fixture(p).gain : id == 1 ? fixture(p).choice : id == 3 ? fixture(p).extra : 0; return id <= 3; };
        parameters.flush = [](const clap_plugin_t* p, const clap_input_events_t*, const clap_output_events_t* out)
        { fixture(p).emit(out); };
    }
};
}

juce::var runOpenStudioCLAPAutomationRegression()
{
    const auto setupFailure = [](const char* reason)
    {
        auto* result = new juce::DynamicObject();
        result->setProperty("plugin", "CLAP automation protocol fixture");
        result->setProperty("pass", false);
        result->setProperty("setupFailure", reason);
        return juce::var(result);
    };
    // Timer dispatch depends on JUCE's message queue as well as its clock.
    // Headless startup has not entered the normal app dispatch loop yet.
    const auto dispatchUntil = [](const std::function<bool()>& ready, int milliseconds)
    {
        const auto deadline=juce::Time::getMillisecondCounterHiRes()+milliseconds;
        do
        {
            juce::MessageManager::getInstance()->runDispatchLoopUntil(5);
            juce::Timer::callPendingTimersSynchronously();
        } while(!ready()&&juce::Time::getMillisecondCounterHiRes()<deadline);
    };
    CLAPAutomationFixture fixture;
    auto context = std::make_unique<CLAPHostContext>();
    context->plugin = &fixture.plugin;
    auto* host = context.get();
    juce::PluginDescription description;
    description.name = "CLAP protocol fixture";
    auto instance = std::make_shared<CLAPPluginInstance>(nullptr, &fixture.plugin, description, context);
    const auto* timerExtension = static_cast<const clap_host_timer_support_t*>(
        host->host.get_extension(&host->host, CLAP_EXT_TIMER_SUPPORT));
    const auto* guiExtension = static_cast<const clap_host_gui_t*>(
        host->host.get_extension(&host->host, CLAP_EXT_GUI));
    bool extensionsPass = timerExtension != nullptr && guiExtension != nullptr
        && host->host.get_extension(&host->host, CLAP_EXT_PARAMS) != nullptr
        && host->host.get_extension(&host->host, nullptr) == nullptr
        && host->host.get_extension(&host->host, "openstudio.unknown-extension") == nullptr;
    clap_id timerId = CLAP_INVALID_ID;
    bool timerPass = extensionsPass;
    if (timerExtension != nullptr)
    {
        timerPass = !timerExtension->register_timer(&host->host, 0, &timerId)
            && !timerExtension->register_timer(&host->host, 5, nullptr)
            && !timerExtension->register_timer(&host->host, UINT32_MAX, &timerId)
            && !timerExtension->unregister_timer(&host->host, CLAP_INVALID_ID)
            && timerExtension->register_timer(&host->host, 5, &timerId)
            && timerId != 0 && timerId != CLAP_INVALID_ID;
        bool rejectedWorkerThread = false;
        std::thread worker([&] {
            clap_id workerTimerId = CLAP_INVALID_ID;
            rejectedWorkerThread = !timerExtension->register_timer(&host->host, 5, &workerTimerId)
                && !timerExtension->unregister_timer(&host->host, timerId);
        });
        worker.join();
        timerPass = timerPass && rejectedWorkerThread;
        host->host.request_callback(&host->host);
        dispatchUntil([&]{return fixture.timerCalls>0&&fixture.mainThreadCalls>0;},1000);
        timerPass = timerPass && fixture.timerCalls > 0 && fixture.lastTimerId == timerId
            && fixture.mainThreadCalls == 1;
    }
    if (guiExtension != nullptr)
        extensionsPass = extensionsPass && !guiExtension->request_resize(&host->host, 640, 480)
            && !guiExtension->request_show(&host->host) && !guiExtension->request_hide(&host->host);
    if (instance->getParameters().size() != 3
        || std::any_of(instance->getParameters().begin(), instance->getParameters().end(),
                       [](const auto* parameter) { return parameter == nullptr; }))
        return setupFailure("Initial CLAP parameter enumeration is incomplete");
    PluginParameterCapture capture(instance);
    instance->prepareToPlay(48000, 64);
    bool pass = instance->getParameters().size() == 3 && instance->getParameters()[0]->isAutomatable()
        && instance->getParameters()[1]->isDiscrete() && !instance->getParameters()[2]->isAutomatable();
    juce::AudioBuffer<float> audio(2, 64);
    juce::MidiBuffer midi;
    for (auto* parameter : { instance->getParameters()[0], instance->getParameters()[1] })
        parameter->setValue(parameter == instance->getParameters()[0] ? 0.3f : 0.63f);
    for (int channel = 0; channel < 2; ++channel) juce::FloatVectorOperations::fill(audio.getWritePointer(channel), 1.0f, 64);
    instance->processBlock(audio, midi);
    pass = pass && fixture.validHostEvents && fixture.received == 2 && std::abs(audio.getSample(0, 63) - 0.3f) < 1.0e-6f
        && fixture.choice == 2;
    instance->processBlock(audio, midi);
    pass = pass && fixture.received == 2;
    juce::Array<juce::var> events;
    capture.drain("track", false, 0, events);
    pass = pass && events.isEmpty();
    fixture.gain = 0.75;
    fixture.phase = 1;
    const auto* extension = static_cast<const clap_host_params_t*>(host->host.get_extension(&host->host, CLAP_EXT_PARAMS));
    if (extension == nullptr) return setupFailure("CLAP parameter host extension is unavailable");
    extension->request_flush(&host->host);
    flushOpenStudioCLAPParameterEvents(instance.get());
    capture.drain("track", false, 0, events);
    const auto gestureState = capture.stateFor(0);
    pass = pass && events.size() == 2 && events[0]["phase"].toString() == "begin"
        && events[1]["phase"].toString() == "value" && gestureState != nullptr && gestureState->gesture.load()
        && std::abs(instance->getParameters()[0]->getValue() - 0.75f) < 1.0e-6f;
    events.clear();
    juce::Thread::sleep(220);
    capture.drain("track", false, 0, events);
    const auto idleTouchState = capture.stateFor(0);
    pass = pass && events.isEmpty() && idleTouchState != nullptr && idleTouchState->touching.load();
    fixture.phase = 2;
    extension->request_flush(&host->host);
    flushOpenStudioCLAPParameterEvents(instance.get());
    capture.drain("track", false, 0, events);
    pass = pass && events.size() == 1 && events[0]["phase"].toString() == "end";
    events.clear();
    fixture.gain = 0.4;
    fixture.phase = 3;
    extension->request_flush(&host->host);
    flushOpenStudioCLAPParameterEvents(instance.get());
    capture.drain("track", false, 0, events);
    pass = pass && events.isEmpty() && std::abs(instance->getParameters()[0]->getValue() - 0.4f) < 1.0e-6f;
    instance->releaseResources();
    fixture.phase = 1;
    extension->request_flush(&host->host);
    host->poll(0, false);
    capture.drain("track", false, 0, events);
    pass = pass && events.size() == 2;
    instance->getParameters()[0]->setValue(0.7f);
    capture.discard();
    events.clear();
    auto* originalChoice = instance->getParameters()[1];
    fixture.renamed = true;
    host->poll(CLAP_PARAM_RESCAN_INFO | CLAP_PARAM_RESCAN_TEXT, false);
    capture.drain("track", false, 0, events);
    const bool infoPass = originalChoice->getName(128) == "Renamed Choice" && events.size() == 1
        && events[0]["phase"].toString() == "metadata";
    instance->prepareToPlay(44100, 64);
    const auto activations = fixture.activations, deactivations = fixture.deactivations;
    host->poll(0, true);
    const bool restartPass = fixture.activations == activations + 1 && fixture.deactivations == deactivations + 1;
    fixture.topology = 1;
    host->poll(CLAP_PARAM_RESCAN_ALL, false);
    events.clear();
    capture.drain("track", false, 0, events);
    const auto* appendedParameter = instance->getParameters().size() == 4
        ? dynamic_cast<juce::HostedAudioProcessorParameter*>(instance->getParameters()[3]) : nullptr;
    if (appendedParameter == nullptr)
        return setupFailure("CLAP topology rescan did not append a hosted parameter");
    const bool topologyPass = instance->getParameters().size() == 4 && instance->getParameters()[1] == originalChoice
        && !instance->getParameters()[0]->isAutomatable() && instance->getParameters()[3]->isAutomatable()
        && appendedParameter->getParameterID() == "3"
        && std::count_if(events.begin(), events.end(), [](const juce::var& event) { return event["phase"].toString() == "metadata"; }) == 1
        && std::none_of(events.begin(), events.end(), [](const juce::var& event) { return event["phase"].toString() == "value"; });
    instance->getParameters()[3]->setValue(.25f);
    const auto received = fixture.received;
    instance->processBlock(audio, midi);
    const bool appendedPass = fixture.received == received + 1 && std::abs(fixture.extra - .25) < 1.0e-6;
    const auto clock = std::make_shared<PluginAutomationClock>();
    clock->update(10.0, 44100.0, true);
    PluginParameterCapture timedCapture(instance, clock);
    fixture.phase = 4;
    {
        const ScopedPluginAutomationProcessing processing(10.0, 44100.0);
        instance->processBlock(audio, midi);
    }
    events.clear();
    timedCapture.drain("track", false, 0, events);
    bool timingPass = events.size() == 3;
    for (int point = 0; point < juce::jmin(3, events.size()); ++point)
    {
        const int offset = point == 0 ? 2 : point == 1 ? 17 : 49;
        const double value = point == 0 ? .2 : point == 1 ? .8 : .3;
        timingPass = timingPass && events[point]["timing"].toString() == "sample"
            && std::abs(static_cast<double>(events[point]["capturedTime"]) - (10.0 + static_cast<double>(offset) / 44100.0)) < 1.0e-10
            && std::abs(static_cast<double>(events[point]["value"]) - value) < 1.0e-6;
    }
    PluginAutomationEventQueue boundedQueue;
    bool boundedPass = true;
    for (size_t index = 0; index < PluginAutomationEventQueue::capacity + 3; ++index)
    {
        PluginAutomationCapturedEvent item; item.parameter = static_cast<int>(index);
        boundedPass = boundedPass && boundedQueue.push(item) == (index < PluginAutomationEventQueue::capacity);
    }
    PluginAutomationCapturedEvent item;
    for (size_t index = 0; index < PluginAutomationEventQueue::capacity; ++index)
        boundedPass = boundedPass && boundedQueue.pop(item) && item.parameter == static_cast<int>(index);
    boundedPass = boundedPass && !boundedQueue.pop(item) && boundedQueue.push(item) && boundedQueue.pop(item);
    fixture.allowTimedEvents = true;
    fixture.hostPointCount = 0;
    AutomationList delivery;
    delivery.setPoints({ { 20.0, .2f }, { 20.0 + 17.0 / 48000.0, .8f }, { 20.0 + 49.0 / 48000.0, .3f } });
    bool deliveryPass = deliverPluginAutomationPoints(instance->getParameters()[3], delivery, 20.0, 48000.0, 64, timedCapture.stateFor(3));
    for (int channel = 0; channel < audio.getNumChannels(); ++channel) juce::FloatVectorOperations::fill(audio.getWritePointer(channel), 1.0f, audio.getNumSamples());
    instance->processBlock(audio, midi);
    double linearError = 0;
    for (int sample = 0; sample < 64; ++sample)
        linearError = juce::jmax(linearError, static_cast<double>(std::abs(audio.getSample(0, sample) - delivery.eval(20.0 + static_cast<double>(sample) / 48000.0))));
    deliveryPass = deliveryPass && linearError < 1.0e-6;
    const auto linearPoints = fixture.hostPointCount;
    deliveryPass = deliveryPass && fixture.hostPointCount > 3 && fixture.validHostEvents;
    delivery.setInterpolation(AutomationInterpolation::Discrete);
    fixture.hostPointCount = 0;
    deliveryPass = deliverPluginAutomationPoints(instance->getParameters()[3], delivery, 20.0, 48000.0, 64, timedCapture.stateFor(3)) && deliveryPass;
    for (int channel = 0; channel < audio.getNumChannels(); ++channel) juce::FloatVectorOperations::fill(audio.getWritePointer(channel), 1.0f, audio.getNumSamples());
    instance->processBlock(audio, midi);
    double discreteError = 0;
    for (int sample = 0; sample < 64; ++sample)
        discreteError = juce::jmax(discreteError, static_cast<double>(std::abs(audio.getSample(0, sample) - (sample < 17 ? .2f : sample < 49 ? .8f : .3f))));
    deliveryPass = deliveryPass && discreteError < 1.0e-6;
    const auto discretePoints = fixture.hostPointCount;
    deliveryPass = deliveryPass && fixture.hostPointCount == 4 && fixture.hostPoints[1].first == 17 && fixture.hostPoints[2].first == 49;
    const auto clearActivations = fixture.activations, clearDeactivations = fixture.deactivations;
    instance->getParameters()[3]->queueValueAtSampleOffset(.91f, 17);
    extension->clear(&host->host, 3, CLAP_PARAM_CLEAR_AUTOMATIONS);
    host->poll(0, false);
    events.clear(); timedCapture.drain("track", false, 0, events);
    uint64_t referenceGeneration = 0;
    bool clearPass = getOpenStudioCLAPParameterReferenceGeneration(instance.get(), 3, referenceGeneration) && referenceGeneration == 1
        && fixture.activations == clearActivations && fixture.deactivations == clearDeactivations
        && std::count_if(events.begin(), events.end(), [](const juce::var& event) { return event["phase"].toString() == "references-cleared" && event["param"].toString() == "plugin_track_0_3"; }) == 1;
    fixture.hostPointCount = 0; instance->processBlock(audio, midi);
    clearPass = clearPass && fixture.hostPointCount == 0;
    extension->clear(&host->host, 3, CLAP_PARAM_CLEAR_MODULATIONS);
    host->poll(0, false); events.clear(); timedCapture.drain("track", false, 0, events);
    getOpenStudioCLAPParameterReferenceGeneration(instance.get(), 3, referenceGeneration);
    clearPass = clearPass && referenceGeneration == 1 && events.isEmpty();
    extension->clear(&host->host, 3, CLAP_PARAM_CLEAR_ALL);
    host->poll(0, false); events.clear(); timedCapture.drain("track", false, 0, events);
    getOpenStudioCLAPParameterReferenceGeneration(instance.get(), 3, referenceGeneration);
    const auto clearedState = timedCapture.stateFor(3);
    clearPass = clearPass && referenceGeneration == 2 && clearedState != nullptr && !clearedState->touching.load();

    // Producers never retry a dropped edit. Verify bounded contention does not
    // corrupt accepted events, reorder a producer, or prevent queue reuse.
    PluginAutomationEventQueue concurrentQueue;
    constexpr size_t producerCount = 4, eventsPerProducer = 25000;
    std::array<std::thread, producerCount> producers;
    std::array<size_t, producerCount> accepted {}, lost {}, consumed {};
    std::array<int64_t, producerCount> previous { -1, -1, -1, -1 };
    std::array<std::vector<bool>, producerCount> seen;
    for (auto& entries : seen) entries.resize(eventsPerProducer, false);
    std::atomic<size_t> finished { 0 };
    for (size_t producer = 0; producer < producerCount; ++producer)
        producers[producer] = std::thread([&, producer] {
            for (size_t sequence = 0; sequence < eventsPerProducer; ++sequence)
            {
                PluginAutomationCapturedEvent event;
                event.parameter = static_cast<int>(producer);
                // The queue owns sequence as its global accepted-write ticket.
                // Preserve the producer-local ordinal in unused fixture data.
                event.listenerGeneration = sequence;
                if (concurrentQueue.push(event)) ++accepted[producer]; else ++lost[producer];
            }
            finished.fetch_add(1, std::memory_order_release);
        });
    bool concurrentPass = true;
    uint64_t previousGlobalSequence = 0;
    const auto consume = [&](const PluginAutomationCapturedEvent& event) {
        const size_t producer = static_cast<size_t>(event.parameter), sequence = static_cast<size_t>(event.listenerGeneration);
        if (producer >= producerCount || sequence >= eventsPerProducer) { concurrentPass = false; return; }
        concurrentPass = concurrentPass && !seen[producer][sequence]
            && static_cast<int64_t>(sequence) > previous[producer]
            && event.sequence == previousGlobalSequence + 1;
        previousGlobalSequence = event.sequence;
        seen[producer][sequence] = true; previous[producer] = static_cast<int64_t>(sequence); ++consumed[producer];
    };
    while (finished.load(std::memory_order_acquire) != producerCount)
        if (concurrentQueue.pop(item)) consume(item); else std::this_thread::yield();
    for (auto& producer : producers) producer.join();
    while (concurrentQueue.pop(item)) consume(item);
    for (size_t producer = 0; producer < producerCount; ++producer)
        concurrentPass = concurrentPass && consumed[producer] == accepted[producer] && accepted[producer] + lost[producer] == eventsPerProducer;
    concurrentPass = concurrentPass && concurrentQueue.push(item) && concurrentQueue.pop(item);
    const auto graph = std::make_shared<juce::AudioProcessorGraph>();
    graph->setParameterTree(juce::AudioProcessorParameterGroup("root", "Root", "/",
        std::make_unique<juce::AudioParameterFloat>(juce::ParameterID("original", 1), "Original", 0.0f, 1.0f, .25f)));
    PluginParameterCapture replacementCapture(graph);
    const auto originalMeaning = pluginParameterMeaning(graph.get(), 0);
    graph->getParameters()[0]->beginChangeGesture(); graph->getParameters()[0]->setValueNotifyingHost(.6f);
    // Balance the processor's own gesture before destroying its parameter.
    // The capture still has queued old-generation begin/value/end events,
    // which replacement must discard rather than replay on the new meaning.
    graph->getParameters()[0]->endChangeGesture();
    graph->setParameterTree(juce::AudioProcessorParameterGroup("root", "Root", "/",
        std::make_unique<juce::AudioParameterFloat>(juce::ParameterID("replacement", 1), "Replacement", 0.0f, 2.0f, .5f)));
    events.clear(); replacementCapture.drain("replacement", false, 0, events);
    const auto replacementState = replacementCapture.stateFor(0);
    bool replacementPass = events.size() == 1 && events[0]["phase"].toString() == "metadata"
        && replacementState != nullptr && !replacementState->touching.load()
        && originalMeaning != pluginParameterMeaning(graph.get(), 0);
    events.clear(); graph->getParameters()[0]->setValueNotifyingHost(.8f); replacementCapture.drain("replacement", false, 0, events);
    replacementPass = replacementPass && events.size() == 1 && events[0]["phase"].toString() == "value"
        && events[0]["metadata"]["hostParamId"].toString() == "replacement";
    // Distinct instances can use the same numeric timer ID without sharing a
    // callback target. Retiring either instance must cancel only its own timers.
    CLAPAutomationFixture otherFixture;
    CLAPHostContext otherHost;
    otherHost.plugin = &otherFixture.plugin;
    const auto* otherTimers = static_cast<const clap_host_timer_support_t*>(
        otherHost.host.get_extension(&otherHost.host, CLAP_EXT_TIMER_SUPPORT));
    clap_id otherId = CLAP_INVALID_ID;
    bool timerLifetimePass = otherTimers != nullptr && timerExtension != nullptr;
    if (timerLifetimePass)
    {
        timerLifetimePass = otherTimers->register_timer(&otherHost.host, 5, &otherId)
            && otherId == timerId && timerExtension->unregister_timer(&host->host, timerId)
            && !timerExtension->unregister_timer(&host->host, timerId);
        const auto retiredTimerCalls = fixture.timerCalls;
        dispatchUntil([&]{return otherFixture.timerCalls>0;},1000);
        timerLifetimePass = timerLifetimePass && fixture.timerCalls == retiredTimerCalls
            && otherFixture.timerCalls > 0 && otherFixture.lastTimerId == otherId;
        clap_id nextId = CLAP_INVALID_ID;
        timerLifetimePass = timerLifetimePass
            && timerExtension->register_timer(&host->host, 5, &nextId) && nextId != timerId;
        host->stop();
        otherHost.stop();
        clap_id retiredId = CLAP_INVALID_ID;
        timerLifetimePass = timerLifetimePass
            && !timerExtension->register_timer(&host->host, 5, &retiredId)
            && timerExtension->unregister_timer(&host->host, nextId)
            && !timerExtension->unregister_timer(&host->host, nextId);
        const auto stoppedOtherCalls = otherFixture.timerCalls;
        dispatchUntil([]{return false;},40);
        timerLifetimePass = timerLifetimePass && fixture.timerCalls == retiredTimerCalls
            && otherFixture.timerCalls == stoppedOtherCalls;
    }
    pass = pass && extensionsPass && timerPass && timerLifetimePass && infoPass && restartPass && topologyPass && appendedPass && timingPass && boundedPass && deliveryPass && clearPass && concurrentPass && replacementPass;
    auto* result = new juce::DynamicObject();
    result->setProperty("plugin", "CLAP host values, choice flags, editor gestures, flush and DONT_RECORD");
    result->setProperty("pass", pass);
    result->setProperty("hostExtensionsPass", extensionsPass);
    result->setProperty("timerDispatchPass", timerPass);
    result->setProperty("timerLifetimePass", timerLifetimePass);
    result->setProperty("metadataRescanPass", infoPass);
    result->setProperty("restartPass", restartPass);
    result->setProperty("stableTopologyPass", topologyPass);
    result->setProperty("appendedParameterPass", appendedPass);
    result->setProperty("sampleOffsetCapturePass", timingPass);
    result->setProperty("boundedQueuePass", boundedPass);
    result->setProperty("sampleOffsetDeliveryPass", deliveryPass);
    result->setProperty("linearError", linearError); result->setProperty("discreteError", discreteError);
    result->setProperty("linearPoints", static_cast<int>(linearPoints)); result->setProperty("discretePoints", static_cast<int>(discretePoints));
    result->setProperty("clearReferencesPass", clearPass);
    result->setProperty("concurrentCaptureQueuePass", concurrentPass);
    result->setProperty("juceParameterReplacementCapturePass", replacementPass);
    result->setProperty("scope", "Native protocol and parameter-topology fixture; vendor CLAP GUI and audio-port topology are not asserted");
    return juce::var(result);
}
