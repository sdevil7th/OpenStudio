#include "RuntimeLocation.h"
#include "IsolatedPlugin.h"
#include "IsolatedPluginProtocol.h"
#include "OwnedChildProcess.h"
#include "JsonEnvelope.h"
#include "CrashDiagnostics.h"
#include <array>
#include <new>
#if JUCE_WINDOWS
#include <windows.h>
#else
#include "IsolatedPluginPosix.h"
#endif

namespace
{
using namespace IsolatedPluginProtocol;
IsolatedPlugin::BusesProperties readBuses(const juce::var& metadata, bool& valid)
{
    IsolatedPlugin::BusesProperties result;
    for (const bool input : { true, false })
    {
        auto value = metadata.getProperty(input ? "inputs" : "outputs", {});
        const auto* buses = value.getArray();
        if (!buses || buses->size() > 16) { valid = false; return {}; }
        int total = 0;
        for (const auto& bus : *buses)
        {
            const auto types = bus.getProperty("channels", {});
            if (!types.isArray() || types.size() > channels) { valid = false; return {}; }
            juce::AudioChannelSet set;
            for (const auto& type : *types.getArray())
            {
                const int channel = static_cast<int>(type);
                if (!type.isInt() || channel <= 0 || channel > 4096 || set.getChannelTypes().contains(static_cast<juce::AudioChannelSet::ChannelType>(channel)))
                { valid = false; return {}; }
                set.addChannel(static_cast<juce::AudioChannelSet::ChannelType>(channel));
            }
            const bool enabled = static_cast<bool>(bus.getProperty("enabled", false));
            if (enabled) total += set.size();
            if (total > channels) { valid = false; return {}; }
            result = input ? result.withInput(bus.getProperty("name", "Input").toString(), set, enabled)
                           : result.withOutput(bus.getProperty("name", "Output").toString(), set, enabled);
        }
    }
    return result;
}
class RemoteParameter final : public juce::HostedAudioProcessorParameter
{
public:
    RemoteParameter(Shared& state, ParameterPacket& queue, int index, juce::var data)
        : shared(state), slot(state.params[index]), pending(queue), parameterIndex(static_cast<uint32_t>(index)), metadata(std::move(data)),
          sampleAccurate(static_cast<bool>(metadata.getProperty("sampleAccurate", false))),
          linearQueue(static_cast<bool>(metadata.getProperty("linearQueue", false))), automatable(static_cast<bool>(metadata.getProperty("automatable", true))),
          discrete(static_cast<bool>(metadata.getProperty("discrete", false))), boolean(static_cast<bool>(metadata.getProperty("boolean", false))),
          steps(juce::jmax(2, static_cast<int>(metadata.getProperty("steps", getDefaultNumParameterSteps())))),
          category(static_cast<Category>(static_cast<int>(metadata.getProperty("category", 0)))), choices(metadata.getProperty("enumLabels", {}))
    { updatePresentation(metadata); }
    float getValue() const override
    {
        const auto dispatched = editorDispatchValue.load();
        if (std::isfinite(dispatched)) return dispatched;
        const auto automated = automationValue.load();
        if (std::isfinite(automated)) return automated;
        const auto value = slot.revision.load(std::memory_order_acquire) == slot.acknowledged.load(std::memory_order_acquire)
            ? slot.actual.load() : slot.desired.load();
        return std::isfinite(value) ? juce::jlimit(0.0f, 1.0f, value) : 0.0f;
    }
    void setValue(float value) override
    {
        if (!std::isfinite(value)) return;
        automationValue.store(std::numeric_limits<float>::quiet_NaN());
        slot.desired.store(juce::jlimit(0.0f, 1.0f, value));
        slot.revision.fetch_add(1, std::memory_order_release);
        shared.parameterChanges.fetch_add(1, std::memory_order_release);
    }
    bool supportsSampleAccurateAutomation() const noexcept override { return sampleAccurate; }
    bool supportsLinearAutomationQueue() const noexcept override { return linearQueue; }
    bool queueValueAtSampleOffset(float value, int offset) noexcept override
    {
        if (!supportsSampleAccurateAutomation() || !isAutomatable() || offset < 0 || !std::isfinite(value)) return false;
        const auto bounded = juce::jlimit(0.0f, 1.0f, value);
        if (!pending.add(parameterIndex, static_cast<uint32_t>(offset), bounded)) return false;
        automationValue.store(bounded); return true;
    }
    float getDefaultValue() const override { return defaultValue.load(); }
    juce::String getName(int length) const override {
        const auto name = std::atomic_load(&displayName);
        return name ? name->substring(0, length) : juce::String("Parameter");
    }
    void updatePresentation(const juce::var& data) {
        std::atomic_store(&displayName, std::make_shared<const juce::String>(data.getProperty("name", "Parameter").toString().substring(0, 256)));
        defaultValue.store(juce::jlimit(0.0f, 1.0f, static_cast<float>(data.getProperty("default", 0))));
    }
    // Generic proxy controls expose normalized values, not the plugin's unit
    // conversion. The native worker editor retains the exact plugin display.
    juce::String getLabel() const override { return {}; }
    juce::String getParameterID() const override { return metadata.getProperty("id", "").toString(); }
    int getNumSteps() const override { return steps; }
    bool isDiscrete() const override { return discrete; }
    bool isBoolean() const override { return boolean; }
    Category getCategory() const override { return category; }
    bool isAutomatable() const override { return automatable; }
    // A normalized fallback is explicit; the real native editor retains the
    // plugin's exact units/value parser rather than inventing a linear mapping.
    juce::String getText(float value, int length) const override {
        if (const auto* labels = choices.getArray(); labels && !labels->isEmpty())
            return (*labels)[juce::jlimit(0, labels->size() - 1, juce::roundToInt(value * static_cast<float>(labels->size() - 1)))].toString().substring(0, length);
        return (juce::String(value * 100.0f, 1) + "%").substring(0, length);
    }
    float getValueForText(const juce::String& text) const override {
        if (const auto* labels = choices.getArray(); labels && labels->size() > 1)
            for (int index = 0; index < labels->size(); ++index) if ((*labels)[index].toString() == text) return static_cast<float>(index) / static_cast<float>(labels->size() - 1);
        return juce::jlimit(0.0f, 1.0f, text.getFloatValue() / 100.0f);
    }
    void dispatchEditorChanges()
    {
        const auto flags = slot.editorEvents.exchange(0, std::memory_order_acq_rel);
        if (flags) automationValue.store(std::numeric_limits<float>::quiet_NaN());
        if ((flags & 1u) && !editorGesture) { beginChangeGesture(); editorGesture = true; }
        if (flags & 2u) sendValueChangedMessageToListeners(slot.editorValue.load());
        if ((flags & 4u) && editorGesture) { endChangeGesture(); editorGesture = false; }
    }
    void dispatchEditorEvent(const PluginAutomationCapturedEvent& event)
    {
        const ScopedPluginAutomationExternalCapture context(event);
        automationValue.store(std::numeric_limits<float>::quiet_NaN());
        editorDispatchValue.store(event.value);
        if (event.phase == 1u && !editorGesture) { beginChangeGesture(); editorGesture = true; }
        else if (event.phase == 2u) sendValueChangedMessageToListeners(event.value);
        else if (event.phase == 4u && editorGesture) { endChangeGesture(); editorGesture = false; }
        editorDispatchValue.store(std::numeric_limits<float>::quiet_NaN());
    }
    void discardEditorChanges()
    {
        slot.editorEvents.store(0);
        automationValue.store(std::numeric_limits<float>::quiet_NaN());
        if (editorGesture) { endChangeGesture(); editorGesture = false; }
    }
private:
    bool editorGesture = false;
    Shared& shared;
    Parameter& slot;
    ParameterPacket& pending;
    uint32_t parameterIndex;
    std::atomic<float> automationValue { std::numeric_limits<float>::quiet_NaN() }, editorDispatchValue { std::numeric_limits<float>::quiet_NaN() };
    juce::var metadata;
    std::shared_ptr<const juce::String> displayName;
    std::atomic<float> defaultValue { 0.0f };
    const bool sampleAccurate, linearQueue, automatable;
    const bool discrete, boolean;
    const int steps;
    const Category category;
    const juce::var choices;
};
}

struct IsolatedPlugin::Impl
{
    juce::PluginDescription description;
    juce::var metadata;
    juce::File directory, stateFile;
    OwnedChildProcess child;
    Shared* shared = nullptr;
#if JUCE_WINDOWS
    HANDLE mapping = nullptr, wake = nullptr;
#else
    PosixMapping mapping;
    PosixWake wake;
#endif
    juce::CriticalSection controlLock;
    std::atomic<bool> paused { true };
    std::atomic<int> readers { 0 };
    std::atomic<uint32_t> fault { healthy };
    juce::MemoryBlock acknowledgedState;
    juce::AudioBuffer<float> input, output;
    juce::MidiBuffer returnedMidi;
    MidiPacket inputMidi, outputMidi;
    ParameterPacket pendingParameters, inputParameters;
    PluginAutomationProcessingContext inputAutomationContext;
    uint64_t automationEpoch = 0;
    juce::AudioPlayHead::PositionInfo inputPosition;
    bool hasInputPosition = false, prepared = false;
    uint32_t controlSequence = 0, generation = 0;
    uint32_t presentationRevision = 0;
    uint64_t sequence = 0;
    int quantum = 512, channelCount = 2, cursor = 0, consecutiveMisses = 0;
    double rate = 44100;
    std::atomic<bool> offline { false };
    std::atomic<bool> resetPending { false };
    int warmup = 2;
    bool loggedFault = false;
    juce::String mappingName;

    ~Impl()
    {
        paused.store(true);
        if (child.isRunning())
        {
            if (shared) { shared->command.store(stop); shared->request.store(++controlSequence, std::memory_order_release); }
            const std::atomic<bool> wait { true };
            if (!child.waitForProcessToFinish(250, wait)) child.kill();
        }
#if JUCE_WINDOWS
        if (shared) UnmapViewOfFile(shared);
        if (mapping) CloseHandle(mapping);
        if (wake) CloseHandle(wake);
#endif
        // Only our one generated state artifact and its now-empty private folder.
        if (stateFile != juce::File()) stateFile.deleteFile();
        if (directory != juce::File()) directory.deleteFile();
    }
    bool transact(uint32_t command, uint32_t argument = 0, int timeoutMs = 10000)
    {
        const juce::ScopedLock lock(controlLock);
        if (!shared || fault.load() != healthy) return false;
        const bool editorOnly = command == showEditor || command == hideEditor;
        const bool wasPaused = editorOnly ? paused.load() : paused.exchange(true, std::memory_order_seq_cst);
        const auto started = juce::Time::getMillisecondCounterHiRes();
        while (!editorOnly && readers.load(std::memory_order_seq_cst) != 0)
        {
            if (juce::Time::getMillisecondCounterHiRes() - started > timeoutMs) { fault.store(deadline); return false; }
            juce::Thread::sleep(1);
        }
        shared->commandArgument = argument;
        shared->success.store(0);
        shared->command.store(command);
        shared->request.store(++controlSequence, std::memory_order_release);
        while (shared->response.load(std::memory_order_acquire) != controlSequence)
        {
            if (!child.isRunning()) { fault.store(childExited); return false; }
            if (juce::Time::getMillisecondCounterHiRes() - started > timeoutMs)
            { fault.store(deadline); child.kill(); return false; }
            juce::Thread::sleep(1);
        }
        const auto workerFault = shared->fault.load();
        if (shared->success.load() != 1 || workerFault != healthy)
        { fault.store(workerFault != healthy ? workerFault : controlFailure); return false; }
        if (!editorOnly) paused.store(wasPaused, std::memory_order_seq_cst);
        return true;
    }
    bool quiesce()
    {
        paused.store(true, std::memory_order_seq_cst);
        const auto started = juce::Time::getMillisecondCounterHiRes();
        while (readers.load(std::memory_order_seq_cst))
        {
            if (juce::Time::getMillisecondCounterHiRes() - started > 2500) { fault.store(deadline); return false; }
            juce::Thread::sleep(1);
        }
        return true;
    }
    bool launch(double sampleRate, int block, juce::String& error, juce::var& candidateMetadata)
    {
        rate = sampleRate; quantum = juce::jlimit(128, frames, block);
        if (!shared)
        {
           #if JUCE_WINDOWS
            const auto name = "Local\\OpenStudio-Isolated-" + juce::Uuid().toString();
            mappingName = name;
            mapping = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0, sizeof(Shared), name.toWideCharPointer());
            wake = CreateEventW(nullptr, FALSE, FALSE, (name + "-wake").toWideCharPointer());
            if (!mapping || !wake) { error = "Cannot allocate isolated plugin transport"; return false; }
            auto* storage = MapViewOfFile(mapping, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(Shared));
            if (!storage) { error = "Cannot map isolated plugin transport"; return false; }
            shared = new (storage) Shared();
            directory = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("OpenStudio-Isolated")
                .getChildFile(juce::Uuid().toString().substring(0, 16));
            if (!directory.createDirectory()) { error = "Cannot create isolated plugin state folder"; return false; }
           #else
            shared = mapping.create();
            if (!shared) { error = "Cannot reserve shared memory for the isolated plugin"; return false; }
            const auto candidate = juce::File::getSpecialLocation(juce::File::tempDirectory)
                .getChildFile("OpenStudio-Isolated-" + juce::Uuid().toString());
            if (::mkdir(candidate.getFullPathName().toRawUTF8(), 0700) != 0)
            { error = "Cannot create private isolated plugin state folder"; return false; }
            directory = candidate;
           #endif
            stateFile = directory.getChildFile("state.bin");
        }
       #if JUCE_WINDOWS
        if (!child.start({ OpenStudioRuntime::executableFile().getFullPathName(),
                           "--isolated-plugin-worker", mappingName }, 0))
       #else
        // Existing automation proxies retain their mapping across restarts.
        // A fresh wake handle prevents the old worker signalling its replacement.
        shared->wakePending.store(0);
        if (!wake.create(mappingName)) { error = "Cannot create isolated plugin signal"; return false; }
        const juce::ScopeGuard removeName{[&] { wake.unlinkName(); }};
        if (!child.start({ OpenStudioRuntime::executableFile().getFullPathName(),
                           "--isolated-plugin-worker", mappingName }, 0, {}, mapping.descriptor()))
       #endif
        { error = "Cannot launch isolated plugin worker"; return false; }
        shared->rate = rate; shared->quantum = static_cast<uint32_t>(quantum);
        auto request = std::make_unique<juce::DynamicObject>();
        request->setProperty("description", description.createXml()->toString());
        request->setProperty("stateFile", stateFile.getFullPathName());
        const auto text = juce::JSON::toString(juce::var(request.release()), true);
        if (text.getNumBytesAsUTF8() >= metadataBytes) { error = "Plugin description is too large"; return false; }
        memcpy(shared->text, text.toRawUTF8(), text.getNumBytesAsUTF8() + 1);
        shared->textBytes = static_cast<uint32_t>(text.getNumBytesAsUTF8());
        const bool initialised = transact(initialise, 0, 20000);
        const bool replied = shared->response.load(std::memory_order_acquire) == controlSequence && controlSequence != 0;
       #if !JUCE_WINDOWS
        if (replied) wake.attachedByChild();
       #endif
        if (!initialised) {
            error = "Isolated plugin failed to initialise (no in-process fallback)";
            if (replied) {
                const auto failureText = shared->controlText();
                if (hasBoundedJsonEnvelope(failureText, metadataBytes)) {
                    const auto failure = juce::JSON::parse(failureText);
                    const auto reason = failure.getProperty("error", {}).toString().substring(0, 1024);
                    if (reason.isNotEmpty()) error += ": " + reason;
                }
            }
            return false;
        }
        const auto response = shared->controlText();
        if (!hasBoundedJsonEnvelope(response, metadataBytes)) { error = "Invalid isolated metadata envelope"; return false; }
        candidateMetadata = juce::JSON::parse(response);
        const auto params = candidateMetadata.getProperty("parameters", {}), programs = candidateMetadata.getProperty("programs", {});
        if (!candidateMetadata.isObject() || !params.isArray() || params.size() > parameters
            || static_cast<uint32_t>(params.size()) != shared->parameterCount || !programs.isArray() || programs.size() > 4096)
        { error = "Unsupported isolated parameter/program layout"; return false; }
        return true;
    }
    bool waitForSlot(Slot& slot)
    {
        if (!offline.load()) return slot.state.load(std::memory_order_acquire) == 3;
        // ONLY offline render/test threads can wait. Realtime never enters here.
        const auto started = juce::Time::getMillisecondCounterHiRes();
        while (slot.state.load(std::memory_order_acquire) != 3)
        {
            const auto workerFault = shared->fault.load();
            if (workerFault != healthy) { fault.store(workerFault); return false; }
            if (!child.isRunning()) { fault.store(childExited); return false; }
            if (juce::Time::getMillisecondCounterHiRes() - started > 2000) { fault.store(deadline); return false; }
            juce::Thread::sleep(1);
        }
        return true;
    }
    void beginQuantum()
    {
        output.clear(); outputMidi.clear();
        if (warmup > 0) { --warmup; return; }
        const auto wanted = sequence - 2;
        auto& slot = shared->packets[wanted % slots];
        if (waitForSlot(slot) && slot.sequence == wanted && slot.generation == generation)
        {
            // Validate the same bounded snapshot subsequently consumed by the callback.
            outputMidi = slot.midi;
            if (!outputMidi.valid(quantum)) { outputMidi.clear(); fault.store(invalidPacket); return; }
            for (int channel = 0; channel < channelCount; ++channel)
            {
                const auto* source = slot.audio[channel];
                for (int i = 0; i < quantum; ++i)
                    if (!std::isfinite(source[i])) { fault.store(invalidAudio); return; }
                output.copyFrom(channel, 0, source, quantum);
            }
            slot.state.store(0, std::memory_order_release);
            consecutiveMisses = 0;
        }
        else if (++consecutiveMisses >= 8) fault.store(deadline);
    }
    void submitQuantum()
    {
        auto& slot = shared->packets[sequence % slots];
        auto state = slot.state.load(std::memory_order_acquire);
        // A completed late packet may be discarded, never an in-flight packet.
        if (state == 3 && slot.sequence < sequence) { slot.state.store(0); state = 0; }
        if (state != 0) { if (++consecutiveMisses >= 8) fault.store(deadline); return; }
        slot.sequence = sequence; slot.generation = generation;
        slot.hasPosition = hasInputPosition; slot.position = inputPosition;
        slot.midi = inputMidi;
        slot.automation.count = inputParameters.count;
        std::copy_n(inputParameters.points.begin(), inputParameters.count, slot.automation.points.begin());
        slot.automationContext = inputAutomationContext;
        for (int channel = 0; channel < channelCount; ++channel)
            memcpy(slot.audio[channel], input.getReadPointer(channel), static_cast<size_t>(quantum) * sizeof(float));
        slot.state.store(1, std::memory_order_release);
#if JUCE_WINDOWS
        SetEvent(wake); // Signal only; no wait, mutex, pipe or file access on RT.
#else
        wake.signal(*shared);
#endif
    }
};

std::unique_ptr<IsolatedPlugin> IsolatedPlugin::create(const juce::PluginDescription& description, double rate, int block, juce::String& error)
{
    if (!std::isfinite(rate) || rate < 8000 || rate > 384000 || block <= 0 || block > frames)
    { error = "Unsupported isolated sample rate/block size"; return {}; }
    auto state = std::make_unique<Impl>();
    state->description = description;
    if (!state->launch(rate, block, error, state->metadata)) return {};
    bool valid = true;
    const auto buses = readBuses(state->metadata, valid);
    if (!valid) { error = "Unsupported isolated bus layout (maximum 32 active channels)"; return {}; }
    auto result = std::unique_ptr<IsolatedPlugin>(new IsolatedPlugin(std::move(state), buses));
    result->prepareToPlay(rate, block);
    if (!result->isHealthy()) { error = result->failureDescription(); return {}; }
    return result;
}
IsolatedPlugin::IsolatedPlugin(std::unique_ptr<Impl> state, const BusesProperties& buses)
    : AudioPluginInstance(buses), impl(std::move(state))
{
    impl->channelCount = juce::jmax(isMidiEffect() ? 2 : 1, getTotalNumInputChannels(), getTotalNumOutputChannels());
    const auto params = impl->metadata.getProperty("parameters", {});
    for (int i = 0; i < params.size(); ++i) addHostedParameter(std::make_unique<RemoteParameter>(*impl->shared, impl->pendingParameters, i, params[i]));
    impl->returnedMidi.ensureSize(32768);
    startTimer(100);
}
IsolatedPlugin::~IsolatedPlugin() { stopTimer(); }
const juce::String IsolatedPlugin::getName() const { return impl->description.name; }
void IsolatedPlugin::fillInPluginDescription(juce::PluginDescription& value) const { value = impl->description; value.hasARAExtension = false; }
bool IsolatedPlugin::acceptsMidi() const { return static_cast<bool>(impl->metadata.getProperty("acceptsMidi", false)); }
bool IsolatedPlugin::producesMidi() const { return static_cast<bool>(impl->metadata.getProperty("producesMidi", false)); }
bool IsolatedPlugin::isMidiEffect() const { return static_cast<bool>(impl->metadata.getProperty("midiEffect", false)); }
double IsolatedPlugin::getTailLengthSeconds() const
{ const auto value = static_cast<double>(impl->metadata.getProperty("tail", 0)); return std::isfinite(value) ? juce::jlimit(0.0, 3600.0, value) : 0; }
bool IsolatedPlugin::isBusesLayoutSupported(const BusesLayout& layout) const { return layout == getBusesLayout(); }
bool IsolatedPlugin::isHealthy() const noexcept { return impl->fault.load() == healthy && impl->shared->fault.load() == healthy; }
const std::atomic<uint32_t>* IsolatedPlugin::faultFlag() const noexcept { return &impl->fault; }
int IsolatedPlugin::transportLatencySamples() const noexcept { return 2 * impl->quantum; }
uint32_t IsolatedPlugin::processId() const { return static_cast<uint32_t>(impl->child.getProcessId()); }
juce::String IsolatedPlugin::failureDescription() const
{
    auto fault = impl->fault.load();
    if (fault == healthy) fault = impl->shared->fault.load();
    switch (fault)
    {
        case healthy: return "Worker running";
        case childExited: return "The isolated plugin process exited. Other plugins remain hosted separately.";
        case deadline: return "The isolated plugin missed its processing/control deadline and was quarantined.";
        case invalidAudio: return "The isolated plugin produced non-finite audio and was quarantined.";
        case invalidPacket: return "The isolated plugin exceeded its audio/MIDI transport contract.";
        case incompatible: return "The isolated plugin's parameter or channel contract changed. Its worker must be reloaded before automation can resume.";
        default: return "The isolated plugin failed a control or compatibility operation.";
    }
}
void IsolatedPlugin::prepareToPlay(double sampleRate, int block)
{
    const juce::ScopedLock lock(impl->controlLock);
    if (!std::isfinite(sampleRate) || sampleRate < 8000 || sampleRate > 384000 || block <= 0 || block > frames)
    { impl->fault.store(incompatible); return; }
    if (!impl->quiesce()) return;
    if (!isHealthy()) return;
    impl->rate = sampleRate; impl->quantum = juce::jlimit(128, frames, block);
    impl->shared->rate = sampleRate; impl->shared->quantum = static_cast<uint32_t>(impl->quantum);
    impl->shared->generation = ++impl->generation;
    impl->shared->nonRealtime = isNonRealtime() ? 1u : 0u;
    impl->offline.store(isNonRealtime());
    if (!impl->transact(prepare)) return;
    impl->input.setSize(impl->channelCount, impl->quantum); impl->input.clear();
    impl->output.setSize(impl->channelCount, impl->quantum); impl->output.clear();
    impl->inputMidi.clear(); impl->outputMidi.clear();
    impl->pendingParameters.clear(); impl->inputParameters.clear(); impl->automationEpoch = 0;
    impl->cursor = 0; impl->sequence = 0; impl->consecutiveMisses = 0;
    impl->warmup = 2; impl->resetPending.store(false);
    impl->prepared = true;
    setRateAndBufferSizeDetails(sampleRate, block);
    setLatencySamples(transportLatencySamples() + juce::jlimit(0, 3840000, impl->shared->latency.load()));
    impl->paused.store(false, std::memory_order_seq_cst);
}
void IsolatedPlugin::releaseResources()
{ const juce::ScopedLock lock(impl->controlLock); impl->paused.store(true); impl->transact(release); impl->prepared = false; }
void IsolatedPlugin::reset() { impl->resetPending.store(true, std::memory_order_release); }
void IsolatedPlugin::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)
{
    impl->readers.fetch_add(1, std::memory_order_seq_cst);
    struct Leave { std::atomic<int>& readers; ~Leave() { readers.fetch_sub(1, std::memory_order_seq_cst); } } leave { impl->readers };
    if (impl->paused.load(std::memory_order_seq_cst) || !isHealthy() || !impl->prepared)
    {
        impl->pendingParameters.clear();
        if (impl->fault.load() == healthy && impl->shared->fault.load() != healthy) impl->fault.store(impl->shared->fault.load());
        buffer.clear(); midi.clear(); return;
    }
    if (impl->resetPending.exchange(false, std::memory_order_acq_rel))
    {
        ++impl->generation; impl->cursor = 0; impl->warmup = 2;
        impl->input.clear(); impl->output.clear(); impl->inputMidi.clear(); impl->outputMidi.clear();
        impl->inputParameters.clear();
    }
    impl->returnedMidi.clear();
    const auto count = buffer.getNumSamples();
    if (!impl->pendingParameters.valid(static_cast<uint32_t>(count), impl->shared->parameterCount))
    { impl->fault.store(invalidPacket); impl->pendingParameters.clear(); buffer.clear(); midi.clear(); return; }
    const auto context = pluginAutomationProcessingContext;
    if (context.processing)
    {
        impl->shared->captureClock.update(context);
        if (context.epoch != 0 && impl->automationEpoch != 0 && context.epoch != impl->automationEpoch)
        {
            ++impl->generation; impl->cursor = 0; impl->warmup = 2;
            impl->input.clear(); impl->output.clear(); impl->inputMidi.clear(); impl->outputMidi.clear(); impl->inputParameters.clear();
        }
        impl->automationEpoch = context.epoch;
    }
    if (count > impl->quantum || buffer.getNumChannels() < impl->channelCount)
    { impl->fault.store(invalidPacket); buffer.clear(); midi.clear(); return; }
    // Caller storage is preallocated in the engine; a bounded output packet is
    // copied back without swapping away the caller's reserved MIDI capacity.
    int start = 0;
    while (start < count && isHealthy())
    {
        if (impl->cursor == 0)
        {
            impl->beginQuantum(); impl->inputMidi.clear(); impl->inputParameters.clear();
            impl->inputAutomationContext = context;
            impl->inputAutomationContext.position += static_cast<double>(start) / impl->rate;
            const auto position = getPlayHead() ? getPlayHead()->getPosition() : juce::nullopt;
            impl->hasInputPosition = position.hasValue();
            if (position) {
                impl->inputPosition = *position;
                if (const auto samples = position->getTimeInSamples()) impl->inputPosition.setTimeInSamples(*samples + start);
                if (const auto seconds = position->getTimeInSeconds()) impl->inputPosition.setTimeInSeconds(*seconds + start / impl->rate);
                if (const auto ppq = position->getPpqPosition())
                    if (const auto bpm = position->getBpm()) impl->inputPosition.setPpqPosition(*ppq + start / impl->rate * *bpm / 60.0);
            }
        }
        const auto amount = juce::jmin(count - start, impl->quantum - impl->cursor);
        for (uint32_t i = 0; i < impl->pendingParameters.count; ++i)
        {
            const auto& event = impl->pendingParameters.points[i];
            if (event.sample >= static_cast<uint32_t>(start) && event.sample < static_cast<uint32_t>(start + amount)
                && !impl->inputParameters.add(event.index, static_cast<uint32_t>(impl->cursor) + event.sample - static_cast<uint32_t>(start), event.value))
                impl->fault.store(invalidPacket);
        }
        for (const auto event : midi)
            if (event.samplePosition >= start && event.samplePosition < start + amount
                && !impl->inputMidi.add(event.data, event.numBytes, impl->cursor + event.samplePosition - start))
                impl->fault.store(invalidPacket);
        for (uint32_t i = 0; i < impl->outputMidi.count; ++i)
        {
            const auto& event = impl->outputMidi.events[i];
            if (event.sample >= static_cast<uint32_t>(impl->cursor) && event.sample < static_cast<uint32_t>(impl->cursor + amount))
                impl->returnedMidi.addEvent(impl->outputMidi.data.data() + event.offset, static_cast<int>(event.size),
                    start + static_cast<int>(event.sample) - impl->cursor);
        }
        for (int ch = 0; ch < impl->channelCount; ++ch)
        {
            if (ch < buffer.getNumChannels()) impl->input.copyFrom(ch, impl->cursor, buffer, ch, start, amount);
            else impl->input.clear(ch, impl->cursor, amount);
        }
        for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
        {
            if (ch < impl->channelCount) buffer.copyFrom(ch, start, impl->output, ch, impl->cursor, amount);
            else buffer.clear(ch, start, amount);
        }
        impl->cursor += amount; start += amount;
        if (impl->cursor == impl->quantum)
        { impl->submitQuantum(); ++impl->sequence; impl->cursor = 0; }
    }
    midi.clear();
    impl->pendingParameters.clear();
    if (!isHealthy())
    {
        if (impl->fault.load() == healthy) impl->fault.store(impl->shared->fault.load());
        buffer.clear(); return;
    }
    midi.addEvents(impl->returnedMidi, 0, count, 0);
}
int IsolatedPlugin::getNumPrograms() { return impl->metadata.getProperty("programs", {}).size(); }
int IsolatedPlugin::getCurrentProgram() { return juce::jlimit(0, juce::jmax(0, getNumPrograms() - 1), impl->shared->currentProgram.load()); }
void IsolatedPlugin::setCurrentProgram(int index) { if (index >= 0 && index < getNumPrograms()) impl->transact(program, static_cast<uint32_t>(index)); }
const juce::String IsolatedPlugin::getProgramName(int index) { return impl->metadata.getProperty("programs", {})[index].toString(); }
void IsolatedPlugin::getStateInformation(juce::MemoryBlock& state)
{
    const juce::ScopedLock lock(impl->controlLock);
    const juce::ScopeGuard removeState{[&] { impl->stateFile.deleteFile(); }};
    if (impl->transact(getState) && impl->stateFile.existsAsFile() && !impl->stateFile.isSymbolicLink()
        && impl->stateFile.getSize() <= maxStateBytes)
    {
        juce::MemoryBlock value;
        if (impl->stateFile.loadFileAsData(value)) impl->acknowledgedState = std::move(value);
    }
    state = impl->acknowledgedState; // Never replace a saved state with an empty failed RPC.
}
void IsolatedPlugin::setStateInformation(const void* data, int size)
{
    const juce::ScopedLock lock(impl->controlLock);
    if (size < 0 || size > maxStateBytes || (size && !data)) { impl->fault.store(invalidPacket); return; }
    const juce::ScopeGuard removeState{[&] { impl->stateFile.deleteFile(); }};
    juce::TemporaryFile temporary(impl->stateFile);
    if (!temporary.getFile().replaceWithData(data, static_cast<size_t>(size)) || !temporary.overwriteTargetFileWithTemporary())
    { impl->fault.store(controlFailure); return; }
    if (impl->transact(setState))
    {
        impl->acknowledgedState.replaceAll(data, static_cast<size_t>(size));
        PluginAutomationCapturedEvent stale; while (impl->shared->editorQueue.pop(stale)) {}
        for (auto* parameter : getParameters()) if (auto* remote = dynamic_cast<RemoteParameter*>(parameter)) remote->discardEditorChanges();
    }
}
bool IsolatedPlugin::openRemoteEditor()
{
#if JUCE_WINDOWS
    AllowSetForegroundWindow(processId());
    return impl->transact(showEditor, GetCurrentProcessId());
#else
    return impl->transact(showEditor);
#endif
}
void IsolatedPlugin::closeRemoteEditor() { impl->transact(hideEditor, 0, 2000); }
bool IsolatedPlugin::remoteEditorIsOpen() const { return isHealthy() && impl->shared->editorVisible.load() != 0; }
bool IsolatedPlugin::remoteEditorHasFocus() const
{
#if JUCE_WINDOWS
    DWORD foreground = 0; GetWindowThreadProcessId(GetForegroundWindow(), &foreground);
    return remoteEditorIsOpen() && foreground == processId();
#else
    return remoteEditorIsOpen() && impl->shared->editorFocused.load(std::memory_order_acquire) != 0;
#endif
}
bool IsolatedPlugin::setTestFailure(int value) { return impl->transact(testFailure, static_cast<uint32_t>(value)); }
bool IsolatedPlugin::sendTestParameterGesture() { return impl->transact(testParameterGesture); }
bool IsolatedPlugin::takeUnhandledKey(juce::KeyPress& key, bool& repeat)
{
    auto& shared = *impl->shared;
    const auto read = shared.keyRead.load(), write = shared.keyWrite.load(std::memory_order_acquire);
    if (read == write) return false;
    if (write - read > 16) { shared.keyRead.store(write); return false; }
    const auto value = shared.keys[read % 16];
    shared.keyRead.store(read + 1, std::memory_order_release);
    if (!remoteEditorHasFocus() || value.code <= 0 || value.code > 0x40000 || value.character > 0x10ffff) return false;
    if (value.focusGeneration != shared.focusGeneration.load() || keyTimestampMs() - value.ticks > 250) return false;
    key = juce::KeyPress(value.code, juce::ModifierKeys(value.modifiers & juce::ModifierKeys::allKeyboardModifiers), static_cast<juce::juce_wchar>(value.character));
    repeat = value.repeat;
    return true;
}
void IsolatedPlugin::timerCallback()
{
    if (impl->fault.load() == healthy && !impl->child.isRunning()) impl->fault.store(childExited);
    if (!isHealthy())
    {
        if (!impl->loggedFault)
        {
            impl->loggedFault = true;
            OpenStudioCrashDiagnostics::recordBreadcrumb("isolated_plugin_fault", getName() + ": " + failureDescription());
        }
        impl->child.kill();
        return;
    }
    const auto latency = impl->shared->latency.load();
    drainParameterEdits();
    if (latency < 0 || latency > 3840000) { impl->fault.store(invalidPacket); return; }
    const auto total = transportLatencySamples() + latency;
    if (getLatencySamples() != total) setLatencySamples(total);
}
void IsolatedPlugin::drainParameterEdits()
{
    if (!impl->shared || !isHealthy()) return;
    if (impl->shared->parameterPresentationRevision.load(std::memory_order_acquire) != impl->presentationRevision)
    {
        const juce::ScopedLock lock(impl->controlLock);
        if (!impl->transact(getParameterPresentation)) return;
        const auto text = impl->shared->controlText();
        if (!hasBoundedJsonEnvelope(text, metadataBytes)) { impl->fault.store(invalidPacket); return; }
        const auto result = juce::JSON::parse(text), items = result.getProperty("parameters", {});
        const auto revision = static_cast<juce::int64>(result.getProperty("revision", -1));
        auto parametersMetadata = impl->metadata.getProperty("parameters", {});
        if (!items.isArray() || items.size() != getParameters().size() || revision < 0 || revision > UINT32_MAX)
        { impl->fault.store(incompatible); return; }
        for (int index = 0; index < items.size(); ++index)
        {
            const auto& item = items[index];
            const auto value = static_cast<double>(item.getProperty("default", -1));
            if (!item.isObject() || item.getProperty("id", "").toString() != getHostedParameter(index)->getParameterID()
                || !item.getProperty("name", {}).isString() || !std::isfinite(value) || value < 0 || value > 1)
            { impl->fault.store(incompatible); return; }
        }
        for (int index = 0; index < items.size(); ++index)
        {
            if (auto* remote = dynamic_cast<RemoteParameter*>(getParameters()[index])) remote->updatePresentation(items[index]);
            if (auto* data = parametersMetadata[index].getDynamicObject())
                for (const auto* key : { "name", "label", "default" }) data->setProperty(key, items[index].getProperty(key, {}));
        }
        impl->presentationRevision = static_cast<uint32_t>(revision);
        updateHostDisplay(juce::AudioProcessorListener::ChangeDetails().withParameterInfoChanged(true));
    }
    PluginAutomationCapturedEvent event;
    for (size_t i = 0; i < PluginAutomationEventQueue::capacity && impl->shared->editorQueue.pop(event); ++i)
    {
        if (!juce::isPositiveAndBelow(event.parameter, getParameters().size()) || !std::isfinite(event.value)
            || event.value < 0 || event.value > 1 || (event.timed && (!std::isfinite(event.time) || event.time < 0))
            || (event.phase != 1u && event.phase != 2u && event.phase != 4u)) { impl->fault.store(invalidPacket); return; }
        if (auto* remote = dynamic_cast<RemoteParameter*>(getParameters()[event.parameter])) remote->dispatchEditorEvent(event);
    }
    for (auto* parameter : getParameters())
        if (auto* remote = dynamic_cast<RemoteParameter*>(parameter)) remote->dispatchEditorChanges();
}
void flushOpenStudioIsolatedParameterEdits(juce::AudioProcessor* processor)
{
    if (auto* isolated = dynamic_cast<IsolatedPlugin*>(processor)) isolated->drainParameterEdits();
}
uint64_t IsolatedPlugin::takeParameterEditDrops() { return impl->shared ? impl->shared->editorDropped.exchange(0) : 0; }
uint64_t takeOpenStudioIsolatedParameterEditDrops(juce::AudioProcessor* processor)
{
    if (auto* isolated = dynamic_cast<IsolatedPlugin*>(processor)) return isolated->takeParameterEditDrops();
    return 0;
}
bool IsolatedPlugin::restart()
{
    const juce::ScopedLock lock(impl->controlLock);
    if (!impl->quiesce()) return false;
    impl->child.kill();
    const std::atomic<bool> wait { true };
    if (!impl->child.waitForProcessToFinish(2000, wait)) return false;
    const auto oldMetadata = impl->metadata;
    const auto state = impl->acknowledgedState;
    impl->fault.store(healthy); impl->shared->fault.store(healthy);
    impl->shared->request.store(0); impl->shared->response.store(0); impl->shared->command.store(idle);
    impl->shared->editorVisible.store(0); impl->shared->editorFocused.store(0);
    impl->shared->keyRead.store(0); impl->shared->keyWrite.store(0);
    impl->shared->parameterChanges.store(0); impl->shared->resetRequested.store(0);
    impl->shared->parameterPresentationRevision.store(0); impl->presentationRevision = 0;
    PluginAutomationCapturedEvent stale; while (impl->shared->editorQueue.pop(stale)) {}
    impl->shared->editorDropped.store(0); impl->shared->captureClock.ticks.store(0);
    for (auto* parameter : getParameters())
        if (auto* remote = dynamic_cast<RemoteParameter*>(parameter)) remote->discardEditorChanges();
    for (auto& slot : impl->shared->packets) slot.state.store(0);
    for (auto& parameter : impl->shared->params) { parameter.revision.store(0); parameter.acknowledged.store(0); }
    impl->controlSequence = 0; impl->loggedFault = false;
    juce::String error;
    juce::var candidate;
    if (!impl->launch(impl->rate, impl->quantum, error, candidate)) { impl->fault.store(controlFailure); return false; }
    // Existing automation parameters hold references to this mapping. Never
    // replace their identity/layout beneath live graph readers after an update.
    for (const auto* key : { "inputs", "outputs", "acceptsMidi", "producesMidi", "midiEffect" })
        if (juce::JSON::toString(oldMetadata.getProperty(key, {})) != juce::JSON::toString(candidate.getProperty(key, {})))
        { impl->fault.store(incompatible); return false; }
    const auto before = oldMetadata.getProperty("parameters", {}), after = candidate.getProperty("parameters", {});
    if (!before.isArray() || !after.isArray() || before.size() != after.size()) { impl->fault.store(incompatible); return false; }
    for (int index = 0; index < before.size(); ++index)
        for (const auto* key : { "id", "steps", "discrete", "boolean", "automatable", "category", "enumLabels", "sampleAccurate", "linearQueue" })
            if (juce::JSON::toString(before[index].getProperty(key, {})) != juce::JSON::toString(after[index].getProperty(key, {})))
            { impl->fault.store(incompatible); return false; }
    // A rejected candidate must never become the baseline for a second retry.
    impl->metadata = std::move(candidate);
    prepareToPlay(impl->rate, impl->quantum);
    if (state.getSize()) setStateInformation(state.getData(), static_cast<int>(state.getSize()));
    drainParameterEdits();
    return isHealthy();
}

namespace
{
class IsolationStatusEditor final : public juce::AudioProcessorEditor, private juce::Timer
{
public:
    explicit IsolationStatusEditor(IsolatedPlugin& processor) : AudioProcessorEditor(processor), plugin(processor)
    {
        addAndMakeVisible(status); addAndMakeVisible(open); addAndMakeVisible(retry);
        status.setJustificationType(juce::Justification::centredLeft);
        open.setButtonText("Open isolated native editor");
        open.onClick = [this] { plugin.openRemoteEditor(); refresh(); };
        retry.setButtonText("Restart worker");
        retry.onClick = [this] { plugin.restart(); refresh(); };
        setSize(500, 190); refresh(); startTimer(250);
    }
    ~IsolationStatusEditor() override { stopTimer(); plugin.closeRemoteEditor(); }
    void paint(juce::Graphics& graphics) override { graphics.fillAll(juce::Colour(0xff1b1d22)); }
    void resized() override { auto area = getLocalBounds().reduced(16); auto row = area.removeFromBottom(32); retry.setBounds(row.removeFromRight(140)); row.removeFromRight(8); open.setBounds(row); status.setBounds(area.reduced(0, 4)); }
private:
    IsolatedPlugin& plugin;
    juce::Label status;
    juce::TextButton open, retry;
    void refresh()
    {
        status.setText(plugin.failureDescription() + "\nTransport latency: " + juce::String(plugin.transportLatencySamples())
            + " samples.\nRestart restores the last acknowledged state, not unacknowledged editor changes.", juce::dontSendNotification);
        open.setEnabled(plugin.isHealthy());
        retry.setEnabled(!plugin.isHealthy());
    }
    void timerCallback() override { refresh(); }
};
}
juce::AudioProcessorEditor* IsolatedPlugin::createEditor() { return new IsolationStatusEditor(*this); }
