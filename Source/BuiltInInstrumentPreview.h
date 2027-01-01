#pragma once
#include "BuiltInEffects2.h"

// Audition owns separate processor voices. It never enters track MIDI queues,
// recording, or offline export. Four fixed leases permit independent editors.
class BuiltInInstrumentPreview
{
    // Publish velocity in the same atomic word as the strike generation.
    // Releasing between blocks changes only bit 0, so even a short tap
    // reaches the processor with its original velocity. Bit 1 cancels it.
    static constexpr unsigned downBit = 1u, cancelBit = 2u, velocityShift = 2u;
    static constexpr unsigned velocityMask = 127u, generationShift = velocityShift + 7u;
    static constexpr unsigned nextGeneration = 1u << generationShift;
    static unsigned strikeWord(unsigned prior, int velocity) noexcept
    {
        const unsigned generation = (prior & ~(nextGeneration - 1u)) + nextGeneration;
        return generation | (static_cast<unsigned>(velocity) << velocityShift) | downBit;
    }
    static bool validMotion(int colour, int depth) noexcept
    {
        return colour >= 0 && colour <= 127 && depth >= 0 && depth <= 127;
    }
    static int motionWord(int colour, int depth) noexcept { return colour | (depth << 7); }
public:
    static constexpr int defaultVelocity = 100;
    // One atomic value publishes both axes. No held lease is a valid state:
    // a silent pad is prepared by including these coordinates at key-down.
    bool setMotion(const juce::String& session, int colour, int depth)
    {
        if (session.isEmpty() || session.length() > 128 || !validMotion(colour,depth)) return false;
        const juce::ScopedLock lock(controlLock);
        for (auto& slot : slots)
            if (slot.session == session && slot.state.load() > 0 && !slot.stop.load())
            {
                if (!slot.ambient) return false;
                slot.motion.store(motionWord(colour,depth));
                break;
            }
        return true;
    }
    // Change only an already ringing Studio kit. With no live lease the
    // editor holds the value and includes it on the next strike.
    bool setHatPedal(const juce::String& session, int value)
    {
        if (session.isEmpty() || session.length() > 128 || value < 0 || value > 127) return false;
        const juce::ScopedLock lock(controlLock);
        for (auto& slot : slots)
            if (slot.session == session && slot.state.load() > 0 && !slot.stop.load())
            {
                if (!slot.kit) return false;
                slot.hatPedal.store(value);
                break;
            }
        return true;
    }
    bool send(const juce::String& session, const std::shared_ptr<juce::AudioProcessor>& source,
              int note, bool on, double rate,
              const std::function<std::unique_ptr<juce::AudioProcessor>()>& create,
              const std::function<std::function<void()>(juce::AudioProcessor&)>& bind = {},
              int velocity = defaultVelocity, int hatPedal = 0, int colour = 64, int depth = 0)
    {
        if (on && (note < 0 || note >= 128 || velocity < 1 || velocity > 127 || hatPedal < 0 || hatPedal > 127
                   || !validMotion(colour,depth))) return false;
        const juce::ScopedLock lock(controlLock);
        for (auto& slot : slots)
            if (slot.session == session && slot.state.load() > 0)
            {
                if (note == -1 || slot.source.lock() != source || slot.rate != rate)
                {
                    slot.stop.store(true);
                    if (on && note >= 0)
                    {
                        // Let this lease retire independently. The new
                        // source/rate needs a fresh clone for this strike.
                        slot.session.clear();
                        break;
                    }
                    return true;
                }
                if (on && note >= 0 && note < 128 && slot.stop.load())
                {
                    // Stop and panic can both be followed by another tap
                    // before the callback runs. Invalidate every old strike
                    // before the new session is audible. Keep generations
                    // so even a re-press of the same key is observable.
                    for (auto& value : slot.notes) value.store((value.load() & ~downBit) | cancelBit);
                    // Notes already rendered can outlive a key-up, especially
                    // cymbals and long pad releases. Silence those as well.
                    slot.restart.store(true);
                    slot.stop.store(false);
                }
                slot.heartbeat.store(juce::Time::getMillisecondCounter());
                if (note >= 0 && note < 128)
                {
                    // There is only one control writer. A second contact on a
                    // held key must not change the velocity of that strike.
                    auto& key = slot.notes[static_cast<size_t>(note)];
                    const unsigned current = key.load();
                    if (on && slot.kit) slot.hatPedal.store(hatPedal);
                    if (on && slot.ambient) slot.motion.store(motionWord(colour,depth));
                    key.store(on ? (current & downBit ? current : strikeWord(current, velocity)) : current & ~downBit);
                    if (on)
                    {
                        // A tail may have finished while this key was being
                        // published. Either request another block from the
                        // current lease or acquire a fresh one below.
                        int reading = 2;
                        if (!slot.state.compare_exchange_strong(reading,3) && reading == 0) break;
                    }
                }
                return true;
            }
        if (!on || note < 0) return true;
        if (note >= 128) return false;
        if (!source || !std::isfinite(rate) || rate <= 0) return false;
        for (auto& slot : slots)
        {
            int idle = 0;
            if (!slot.state.compare_exchange_strong(idle, -1)) continue;
            slot.processor = create();
            if (!slot.processor) { slot.state.store(0); return false; }
            juce::MemoryBlock state;
            { const juce::ScopedLock guard(source->getCallbackLock()); source->getStateInformation(state); }
            slot.processor->setStateInformation(state.getData(), static_cast<int>(state.getSize()));
            // Isolated audition always reaches the preview stereo output, even
            // when the project routes a drum piece exclusively to an auxiliary bus.
            auto* drums = dynamic_cast<OpenStudioDrumInstrument*>(slot.processor.get());
            if (drums)
                for(auto& output:drums->pieceOutput)output.store(0);
            slot.kit = drums && drums->studio.model.load() == 14;
            slot.hatPedal.store(hatPedal);
            slot.renderedHat = 0;
            // Keep the same attack and release as playback. The clone owns
            // this bank until the lease is retired on the control thread.
            slot.studio = nullptr;
            const auto attach = [&](const auto* voice)
            {
                if (voice && voice->studio.model.load() > 0) slot.studio = &voice->studio;
            };
            attach(dynamic_cast<const OpenStudioBasicSynthInstrument*>(slot.processor.get()));
            attach(dynamic_cast<const OpenStudioPianoInstrument*>(slot.processor.get()));
            attach(dynamic_cast<const OpenStudioCleanGuitarInstrument*>(slot.processor.get()));
            attach(drums);
            const int model = slot.studio ? slot.studio->model.load() : 0;
            slot.ambient = model >= 16 && model <= 18;
            slot.motion.store(motionWord(colour,depth));
            slot.renderedMotion = 64;
            slot.processor->setRateAndBufferSizeDetails(rate, 256);
            slot.processor->prepareToPlay(rate, 256);
            slot.synchronize = bind ? bind(*slot.processor) : std::function<void()>();
            // Up to 128 off/on pairs, each preceded by two moving controls.
            slot.audio.setSize(2, 256); slot.midi.ensureSize(slot.ambient ? 8192 : 4096);
            for (auto& value : slot.notes) value.store(0);
            slot.playing.fill(0); slot.channel = 1;
            slot.notes[static_cast<size_t>(note)].store(strikeWord(0, velocity));
            slot.session = session; slot.source = source; slot.rate = rate; slot.stop.store(false);
            slot.restart.store(false);
            slot.heartbeat.store(juce::Time::getMillisecondCounter()); slot.gain = slot.studio ? 1.f : 0.f; slot.quietSamples = 0;
            slot.state.store(1);
            return true;
        }
        return false;
    }
    // Existing publication states are the source of truth: preparing leases
    // become visible only after state 1 is published, and stop/release tails
    // remain renderable until the callback retires the lease. A publication
    // after this snapshot is picked up by the next callback.
    bool mayRender() const noexcept
    {
        for (const auto& slot : slots)
            if (slot.state.load(std::memory_order_acquire) > 0)
                return true;
        return false;
    }
    void render(float* const* output, int channels, int count, double rate)
    {
        for (auto& slot : slots)
        {
            if (slot.state.load(std::memory_order_acquire) != 1)
                continue;
            int ready = 1;
            if (!slot.state.compare_exchange_strong(ready, 2)) continue;
            // Read the published timestamp before sampling the clock so
            // concurrent UI activity cannot underflow the unsigned age.
            const auto heartbeat = slot.heartbeat.load();
            bool stop = slot.stop.load() || slot.source.expired() || slot.rate != rate
                || ((!slot.studio || slot.quietSamples == 0)
                    && static_cast<juce::uint32>(juce::Time::getMillisecondCounter() - heartbeat) > 5000);
            if (!stop && slot.synchronize) slot.synchronize();
            const bool expired = slot.quietSamples > rate * (slot.studio ? 10.1 : 2.);
            bool held = false;
            for (int start = 0; start < count; start += 256)
            {
                const int length = juce::jmin(256, count - start);
                slot.audio.clear(0, length); slot.midi.clear();
                int previewChannel = 1;
                if (const auto* synth = dynamic_cast<const OpenStudioBasicSynthInstrument*>(slot.processor.get()))
                    if (synth->mpeEnabled.load() >= .5f)
                        previewChannel = synth->mpeLowerMembers.load() > 0 ? 2 : synth->mpeUpperMembers.load() > 0 ? 15 : 1;
                const bool moved = previewChannel != slot.channel;
                const bool restarted = !stop && slot.restart.load() && slot.restart.exchange(false);
                if (moved || restarted)
                {
                    slot.midi.addEvent(juce::MidiMessage::allSoundOff(slot.channel), 0);
                    for (auto& key : slot.playing) key &= ~downBit;
                    slot.channel = previewChannel;
                    if (moved) slot.renderedMotion = -1;
                    if (restarted && slot.studio) slot.gain = 1.f;
                }
                const auto syncControls = [&] {
                    if (stop) return;
                    if (slot.ambient)
                    {
                        const int word = slot.motion.load();
                        if (word == slot.renderedMotion) return;
                        slot.midi.addEvent(juce::MidiMessage::controllerEvent(slot.channel,74,word & 127),0);
                        slot.midi.addEvent(juce::MidiMessage::controllerEvent(slot.channel,1,word >> 7),0);
                        slot.renderedMotion = word;
                        return;
                    }
                    if (!slot.kit) return;
                    const int pedal = slot.hatPedal.load();
                    if (pedal == slot.renderedHat) return;
                    slot.midi.addEvent(juce::MidiMessage::controllerEvent(slot.channel,4,pedal),0);
                    slot.renderedHat = pedal;
                };
                syncControls();
                for (size_t note = 0; note < 128; ++note)
                {
                    const unsigned key = slot.notes[note].load();
                    const unsigned previous = slot.playing[note];
                    const bool strike = !stop && !(key & cancelBit)
                        && (previous >> generationShift) != (key >> generationShift);
                    const bool down = !stop && ((key & downBit) || strike);
                    held = held || down;
                    if ((previous & downBit) && (!down || strike))
                        slot.midi.addEvent(juce::MidiMessage::noteOff(slot.channel, static_cast<int>(note)),0);
                    if (down && (!(previous & downBit) || strike))
                    {
                        // A restart published mid-scan must precede its first
                        // strike. Leave that strike for the next segment.
                        if (slot.restart.load()) break;
                        syncControls(); // A new strike can arrive during the key scan.
                        const auto velocity = static_cast<juce::uint8>((key >> velocityShift) & velocityMask);
                        slot.midi.addEvent(juce::MidiMessage::noteOn(slot.channel, static_cast<int>(note), velocity),0);
                    }
                    // A strike arriving after the stop snapshot belongs
                    // to the next block. Do not acknowledge it here.
                    slot.playing[note] = ((stop ? previous : key) & ~downBit) | unsigned(down);
                }
                float* pointers[] = { slot.audio.getWritePointer(0), slot.audio.getWritePointer(1) };
                juce::AudioBuffer<float> segment(pointers, 2, length);
                slot.processor->processBlock(segment, slot.midi);
                for (int i = 0; i < length; ++i)
                {
                    slot.gain = juce::jlimit(0.0f, 1.0f, slot.gain + (stop || (expired && !held) ? -1.0f : 1.0f) / static_cast<float>(rate * .01));
                    if (channels == 1)
                        output[0][start+i] += (slot.audio.getSample(0,i)+slot.audio.getSample(1,i)) * (.5f*slot.gain);
                    else for (int ch = 0; ch < juce::jmin(2, channels); ++ch)
                        output[ch][start + i] += slot.audio.getSample(ch, i) * slot.gain;
                }
            }
            slot.quietSamples = held ? 0 : slot.quietSamples + count;
            // Bound tails and recover crashed/closed editors even without a
            // final browser message. Retirement/destruction stays off callback.
            // Released Studio notes require no UI heartbeat. Retire after the actual
            // envelope, with a hard ceiling even if a voice fails to finish.
            const bool silent = slot.studio && !held && !slot.studio->active();
            const bool retire = silent || ((stop || (expired && !held)) && slot.gain == 0);
            int reading = 2;
            if (!slot.state.compare_exchange_strong(reading,retire ? 0 : 1))
                slot.state.store(1); // new strike during render, do not retire
        }
    }
    void stopAll() { for (auto& slot : slots) slot.stop.store(true); }
private:
    struct Slot
    {
        std::atomic<int> state { 0 }; // 0 free, -1 preparing, 1 ready, 2 rendering, 3 rendering with new input
        std::atomic<bool> stop { false };
        std::atomic<bool> restart { false };
        std::atomic<int> hatPedal { 0 };
        int renderedHat = 0;
        bool kit = false;
        std::atomic<int> motion { 64 };
        int renderedMotion = 64;
        bool ambient = false;
        std::array<std::atomic<unsigned>, 128> notes {};
        std::array<unsigned, 128> playing {};
        std::atomic<juce::uint32> heartbeat { 0 };
        std::unique_ptr<juce::AudioProcessor> processor;
        const StudioInstrument* studio = nullptr; // owned by processor for this lease
        std::function<void()> synchronize;
        std::weak_ptr<juce::AudioProcessor> source;
        juce::String session;
        juce::AudioBuffer<float> audio;
        juce::MidiBuffer midi;
        double rate = 48000;
        float gain = 0;
        int quietSamples = 0;
        int channel = 1;
    };
    juce::CriticalSection controlLock;
    std::array<Slot, 4> slots;
};
