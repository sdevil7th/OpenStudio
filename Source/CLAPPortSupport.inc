// Members of CLAPPluginInstance. Port topology is fixed between activations;
// JUCE's flattened buffer maps to the advertised port/channel order.
static BusesProperties createBuses(const clap_plugin_t* plugin)
{
    BusesProperties buses;
    if (!plugin) return buses;
    const auto* ports = static_cast<const clap_plugin_audio_ports_t*>(plugin->get_extension(plugin, CLAP_EXT_AUDIO_PORTS));
    if (!ports) return buses;
    if (!ports->count || !ports->get) throw std::runtime_error("Incomplete CLAP audio ports extension");
    for (bool input : { true, false }) {
        const auto count = ports->count(plugin, input);
        if (count > 16) throw std::runtime_error("CLAP audio port count exceeds host capacity");
        uint32_t channels = 0;
        for (uint32_t index = 0; index < count; ++index) {
            clap_audio_port_info_t info {};
            if (!ports->get(plugin, index, input, &info) || info.channel_count == 0 || info.channel_count > 64
                || channels + info.channel_count > 64)
                throw std::runtime_error("Invalid or unsupported CLAP audio port layout");
            channels += info.channel_count;
            const auto layout = info.channel_count == 1 ? juce::AudioChannelSet::mono()
                : info.channel_count == 2 ? juce::AudioChannelSet::stereo()
                : juce::AudioChannelSet::discreteChannels(static_cast<int>(info.channel_count));
            const auto name = juce::String::fromUTF8(info.name, sizeof(info.name));
            if (input) buses = buses.withInput(name.isNotEmpty() ? name : "Input", layout, true);
            else buses = buses.withOutput(name.isNotEmpty() ? name : "Output", layout, true);
        }
    }
    return buses;
}

void scanNotePorts()
{
    inputNotePort = outputNotePort = -1;
    outputNoteDialects = 0;
    const auto* ports = static_cast<const clap_plugin_note_ports_t*>(clapPlugin->get_extension(clapPlugin, CLAP_EXT_NOTE_PORTS));
    if (!ports || !ports->count || !ports->get) return;
    for (bool input : { true, false }) {
        const auto count = juce::jmin(uint32_t(256), ports->count(clapPlugin, input));
        for (uint32_t index = 0; index < count; ++index) {
            clap_note_port_info_t info {};
            if (!ports->get(clapPlugin, index, input, &info)) continue;
            // JUCE supplies one MIDI 1 stream. Prefer its lossless MIDI/MPE
            // dialect; do not claim native note IDs, MIDI 2, or per-note tuning.
            const auto compatible = CLAP_NOTE_DIALECT_MIDI | CLAP_NOTE_DIALECT_MIDI_MPE;
            if (input && (info.supported_dialects & compatible)) { inputNotePort = static_cast<int>(index); break; }
            if (!input && (info.supported_dialects & (compatible | CLAP_NOTE_DIALECT_CLAP))) {
                outputNotePort = static_cast<int>(index); outputNoteDialects = info.supported_dialects; break;
            }
        }
    }
}

void prepareAudioPorts(int maximumFrames)
{
    const auto* declared = static_cast<const clap_plugin_audio_ports_t*>(clapPlugin->get_extension(clapPlugin, CLAP_EXT_AUDIO_PORTS));
    for (bool input : {true, false}) {
        const auto count = declared && declared->count ? declared->count(clapPlugin, input) : 0u;
        if (count != static_cast<uint32_t>(getBusCount(input)))
            throw std::runtime_error("CLAP audio topology changed; reload this plugin");
        for (uint32_t index = 0; index < count; ++index) {
            clap_audio_port_info_t info {};
            if (!declared->get || !declared->get(clapPlugin, index, input, &info)
                || info.channel_count != static_cast<uint32_t>(getChannelCountOfBus(input, static_cast<int>(index))))
                throw std::runtime_error("CLAP channel layout changed; reload this plugin");
        }
    }
    inputAudio.setSize(juce::jmax(1, getTotalNumInputChannels()), maximumFrames);
    outputAudio.setSize(juce::jmax(1, getTotalNumOutputChannels()), maximumFrames);
    inputPointers.resize(static_cast<size_t>(getTotalNumInputChannels()));
    outputPointers.resize(static_cast<size_t>(getTotalNumOutputChannels()));
    inputPorts.resize(static_cast<size_t>(getBusCount(true)));
    outputPorts.resize(static_cast<size_t>(getBusCount(false)));
    const auto prepare = [&](bool input, auto& ports, auto& pointers, auto& audio) {
        int offset = 0;
        for (int bus = 0; bus < getBusCount(input); ++bus) {
            const auto count = getChannelCountOfBus(input, bus);
            for (int channel = 0; channel < count; ++channel)
                pointers[static_cast<size_t>(offset + channel)] = audio.getWritePointer(offset + channel);
            auto& port = ports[static_cast<size_t>(bus)]; port = {};
            port.channel_count = static_cast<uint32_t>(count);
            port.data32 = pointers.data() + offset;
            offset += count;
        }
    };
    prepare(true, inputPorts, inputPointers, inputAudio);
    prepare(false, outputPorts, outputPointers, outputAudio);
    generatedMidi.ensureSize(maxOutputBytes);
}

bool isBusesLayoutSupported(const BusesLayout& layouts) const override
{
    return layouts == declaredLayout;
}

void reset() override
{
    // JUCE can request reset on a control thread. Execute it at the next
    // serialized processing entry, before delivering that block's events.
    resetPending.store(true, std::memory_order_release);
}

void setNonRealtime(bool offline) noexcept override
{
    // Render control is delivered during prepareToPlay on the main thread.
    // Export/freeze already re-prepare and restore every hosted processor.
    juce::AudioProcessor::setNonRealtime(offline);
}

bool appendGeneratedMidi(const void* data, int bytes, int offset)
{
    if (bytes <= 0 || bytes > maxOutputBytes - 8 || outputBytes > maxOutputBytes - bytes - 8) {
        outputOverflow = true; return false;
    }
    generatedMidi.addEvent(data, bytes, offset); outputBytes += bytes + 8;
    return true;
}

static int shortMidiSize(const uint8_t* bytes, int availableBytes = 3)
{
    if (bytes[0] < 0x80 || bytes[0] == 0xf0 || bytes[0] == 0xf7) return 0;
    const int length = juce::MidiMessage::getMessageLengthFromFirstByte(bytes[0]);
    if (length < 1 || length > 3 || length > availableBytes) return 0;
    for (int index = 1; index < length; ++index) if (bytes[index] >= 0x80) return 0;
    return length;
}

void appendOutputPanic()
{
    generatedMidi.clear(); outputBytes = 0;
    for (int channel = 1; channel <= 16; ++channel)
        for (int cc : {64, 66, 120, 123}) {
            const auto message = juce::MidiMessage::controllerEvent(channel, cc, 0);
            appendGeneratedMidi(message.getRawData(), message.getRawDataSize(), 0);
        }
}

BusesLayout declaredLayout;
juce::AudioBuffer<float> inputAudio, outputAudio;
std::vector<float*> inputPointers, outputPointers;
std::vector<clap_audio_buffer_t> inputPorts, outputPorts;
int inputNotePort = -1, outputNotePort = -1;
uint32_t outputNoteDialects = 0;
juce::MidiBuffer generatedMidi;
static constexpr int maxOutputBytes = 65536;
int outputBytes = 0;
bool outputOverflow = false;
std::atomic<bool> resetPending { false };
