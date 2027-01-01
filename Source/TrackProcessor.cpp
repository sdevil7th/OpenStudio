#include "FXRack.h"
#include "MixerGain.h"
#include "PluginAutomationDelivery.h"
#include "PreparedMIDINoteLifetimes.h"
#include "MIDIChaseGestures.h"
#include "MIDIParameterChase.h"
#include "MIDIOutputNotePolicy.h"
#include "AppPaths.h"
#include "TrackProcessor.h"
#include "RealtimeProcessingTrace.h"
#include "IsolatedPlugin.h"
#include "CLAPPluginFormat.h"
#include "PluginParameterIdentity.h"
#include "BuiltInParameterSupport.h"
#include "BuiltInEffects2.h"
#include "CrashDiagnostics.h"

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <thread>
#if JUCE_WINDOWS && JUCE_DEBUG
#include <crtdbg.h>
namespace TrackCallbackHeapProbe
{
thread_local bool active = false;
thread_local int allocations = 0, frees = 0;
_CRT_ALLOC_HOOK previous = nullptr;
int hook(int kind, void* data, size_t size, int blockType, long request, const unsigned char* file, int line)
{
    if (active) {
        if (kind == _HOOK_ALLOC || kind == _HOOK_REALLOC) ++allocations;
        if (kind == _HOOK_FREE) ++frees;
    }
    return previous != nullptr ? previous(kind, data, size, blockType, request, file, line) : 1;
}
}
#endif

// Maximum channel count for the pre-allocated FX processing buffer.
// Must be large enough for multi-output instruments (e.g. Komplete Kontrol = 32 out).
static constexpr int kMaxFXChannels = 64;
static constexpr int kMinimumHostedPluginBlockSize = 512;
static constexpr int kHostBypassLatencyHeadroomSamples = 4096;
static constexpr int kRealtimeFXTailTimerMilliseconds = 250;
static constexpr double kRealtimeFXTailSafetySeconds = 1.0;
static constexpr double kRealtimeFXTailQuietWindowSeconds = 0.65;
static constexpr float kRealtimeFXTailQuietPeak = 3.1622776601683795e-5f; // -90 dBFS
static constexpr juce::uint32 kMIDIActivityHoldMilliseconds = 90;
static constexpr juce::uint32 kMIDIActivityDecayMilliseconds = 360;

namespace
{
// Keep the inaudible bypass history identical to the sample-wise path without
// walking every channel on every frame. A host may supply more than one ring's
// worth of samples, so split at each wrap rather than assuming two spans.
int copyBypassHistory(juce::AudioBuffer<float>& ring,
                      const juce::AudioBuffer<float>& input,
                      int channels, int writePosition) noexcept
{
    const int capacity = ring.getNumSamples();
    for (int source = 0; source < input.getNumSamples();)
    {
        const int count = juce::jmin(capacity - writePosition, input.getNumSamples() - source);
        for (int channel = 0; channel < channels; ++channel)
            ring.copyFrom(channel, writePosition, input, channel, source, count);
        source += count;
        writePosition += count;
        if (writePosition == capacity) writePosition = 0;
    }
    return writePosition;
}

float decayMIDIActivity(float level, juce::uint32 ageMilliseconds) noexcept
{
    if (ageMilliseconds <= kMIDIActivityHoldMilliseconds)
        return level;

    const auto decayAge = ageMilliseconds - kMIDIActivityHoldMilliseconds;
    if (decayAge >= kMIDIActivityDecayMilliseconds)
        return 0.0f;

    return level * (1.0f - static_cast<float>(decayAge)
        / static_cast<float>(kMIDIActivityDecayMilliseconds));
}

float getMIDIMessageActivity(const juce::MidiMessage& message) noexcept
{
    if (message.isNoteOn())
        return juce::jlimit(0.0f, 1.0f, message.getFloatVelocity());
    if (message.isController())
        return juce::jmax(0.12f, juce::jlimit(0.0f, 1.0f,
            static_cast<float>(message.getControllerValue()) / 127.0f));
    if (message.isAftertouch())
        return juce::jmax(0.12f, juce::jlimit(0.0f, 1.0f,
            static_cast<float>(message.getAfterTouchValue()) / 127.0f));
    if (message.isChannelPressure())
        return juce::jmax(0.12f, juce::jlimit(0.0f, 1.0f,
            static_cast<float>(message.getChannelPressureValue()) / 127.0f));
    if (message.isPitchWheel())
        return juce::jmax(0.12f, juce::jlimit(0.0f, 1.0f,
            static_cast<float>(message.getPitchWheelValue()) / 16383.0f));
    if (message.isProgramChange())
        return 0.5f;

    // Note-off and transport/clock/active-sensing messages must not keep an
    // armed track's input meter illuminated.
    return 0.0f;
}

class ScopedTrackRealtimeReader final
{
public:
    explicit ScopedTrackRealtimeReader(
        std::atomic<std::uint32_t>& readersToUse,
        bool active = true) noexcept
        : readers(active ? &readersToUse : nullptr)
    {
        if (readers != nullptr)
            readers->fetch_add(1, std::memory_order_seq_cst);
    }

    ~ScopedTrackRealtimeReader()
    {
        if (readers != nullptr)
            readers->fetch_sub(1, std::memory_order_seq_cst);
    }

    ScopedTrackRealtimeReader(
        const ScopedTrackRealtimeReader&) = delete;
    ScopedTrackRealtimeReader& operator=(
        const ScopedTrackRealtimeReader&) = delete;

private:
    std::atomic<std::uint32_t>* readers = nullptr;
};
}

// juce::MidiOutput::sendBlockOfMessages() allocates one PendingMessage and
// takes an internal CriticalSection for every event. Keep that entire code
// path, along with device lifetime changes, off the audio callback.
class TrackMIDIOutputDispatcher final : private juce::Thread
{
public:
    TrackMIDIOutputDispatcher()
        : juce::Thread("OpenStudio Track MIDI Sender")
    {
    }

    ~TrackMIDIOutputDispatcher() override
    {
        connected.store(false, std::memory_order_release);
        generation.fetch_add(1, std::memory_order_acq_rel);
        signalThreadShouldExit();
        stopThread(-1); // Never forcibly terminate a MIDI driver/allocator call.

        const juce::ScopedLock sl(outputLock);
        releaseOutputNotes();
        output.reset();
        outputDeviceName.clear();
    }

    bool connect(const juce::String& deviceName)
    {
        disconnect();

        std::unique_ptr<juce::MidiOutput> newOutput;
        for (const auto& device : juce::MidiOutput::getAvailableDevices())
        {
            if (device.name == deviceName)
            {
                newOutput = juce::MidiOutput::openDevice(device.identifier);
                break;
            }
        }

        if (newOutput == nullptr)
            return false;

        {
            const juce::ScopedLock sl(outputLock);
            output = std::move(newOutput);
            outputDeviceName = deviceName;
            generation.fetch_add(1, std::memory_order_acq_rel);
            connected.store(true, std::memory_order_release);
        }

        if (!isThreadRunning()
            && !startThread(juce::Thread::Priority::high))
        {
            disconnect();
            return false;
        }

        notify();
        return true;
    }

    void disconnect()
    {
        connected.store(false, std::memory_order_release);
        generation.fetch_add(1, std::memory_order_acq_rel);
        notify();

        const juce::ScopedLock sl(outputLock);
        releaseOutputNotes();
        output.reset();
        outputDeviceName.clear();
    }

    bool isConnected() const noexcept
    {
        return connected.load(std::memory_order_acquire);
    }

    juce::String getDeviceName() const
    {
        const juce::ScopedLock sl(outputLock);
        return outputDeviceName;
    }

    void setMergeKeys(bool merge) noexcept
    {
        // Control thread only; preserve used-channel cleanup history when idle.
        requestedMergeKeys.store(merge,std::memory_order_release);
        const juce::ScopedLock sl(outputLock);
        notePolicy.updateIdlePolicy(merge);
        activeMergeKeys.store(notePolicy.isMerging(),std::memory_order_release);
    }
    bool getMergeKeys() const noexcept { return requestedMergeKeys.load(std::memory_order_acquire); }
    bool mergePending() const noexcept {return getMergeKeys()!=activeMergeKeys.load(std::memory_order_acquire);}

    juce::var diagnostics() const
    {
        auto* value = new juce::DynamicObject();
        value->setProperty("droppedMessages", static_cast<juce::int64>(droppedMessageCount.load()));
        value->setProperty("recoveryCount", static_cast<juce::int64>(recoveryCount.load()));
        value->setProperty("oversizedMessages", static_cast<juce::int64>(oversizedMessageCount.load()));
        value->setProperty("connected", isConnected()); value->setProperty("policyPending", isConnected() && mergePending());
        return value;
    }
    static juce::var regression();

    void enqueueBuffer(const juce::MidiBuffer& buffer,
                       double sampleRate,
                       bool resetMessagesOnly) noexcept
    {
        if (!connected.load(std::memory_order_acquire) || buffer.isEmpty())
            return;

        const double safeSampleRate =
            sampleRate > 0.0 ? sampleRate : 44100.0;
        const double blockStartMs =
            juce::Time::getMillisecondCounterHiRes();
        const double millisecondsPerSample = 1000.0 / safeSampleRate;

        for (const auto metadata : buffer)
        {
            if (resetMessagesOnly
                && !isResetMessage(
                    metadata.data,
                    metadata.numBytes))
            {
                continue;
            }

            const double eventTimeMs =
                blockStartMs
                + static_cast<double>(
                    juce::jmax(0, metadata.samplePosition))
                    * millisecondsPerSample;
            enqueueMessage(
                metadata.data,
                metadata.numBytes,
                eventTimeMs);
        }
    }

private:
    static constexpr int kMaxMessageBytes = 256;

    struct Packet
    {
        std::array<std::uint8_t, kMaxMessageBytes> bytes {};
        double eventTimeMs = 0.0;
        std::uint32_t generation = 0;
        std::uint16_t size = 0;
    };

    static constexpr std::uint32_t kQueueCapacity = 512;
    static_assert(
        (kQueueCapacity & (kQueueCapacity - 1)) == 0);
    static_assert(std::atomic<bool>::is_always_lock_free);
    static_assert(
        std::atomic<std::uint32_t>::is_always_lock_free);

    static bool isResetMessage(const std::uint8_t* bytes,
                               int size) noexcept
    {
        if (bytes == nullptr || size < 1)
            return false;

        const auto status =
            static_cast<std::uint8_t>(bytes[0] & 0xf0u);
        if (status == 0xb0u && size >= 3)
        {
            const auto controller = bytes[1];
            return controller == 64u
                || controller == 66u
                || controller == 120u
                || controller == 121u
                || controller == 123u;
        }

        if (status == 0xe0u && size >= 3)
        {
            const int pitchWheel =
                static_cast<int>(bytes[1])
                | (static_cast<int>(bytes[2]) << 7);
            return pitchWheel == 8192;
        }

        return false;
    }

    bool enqueueMessage(const std::uint8_t* bytes,
                        int size,
                        double eventTimeMs) noexcept
    {
        if (bytes == nullptr
            || size <= 0
            || size > kMaxMessageBytes
            || !connected.load(std::memory_order_acquire))
        {
            if (size > kMaxMessageBytes)
                oversizedMessageCount.fetch_add(
                    1, std::memory_order_relaxed);
            return false;
        }

        const auto write =
            writePosition.load(std::memory_order_relaxed);
        const auto read =
            readPosition.load(std::memory_order_acquire);
        if (write - read >= kQueueCapacity)
        {
            droppedMessageCount.fetch_add(
                1, std::memory_order_relaxed);
            return false;
        }

        auto& packet =
            queue[write & (kQueueCapacity - 1)];
        packet.eventTimeMs = eventTimeMs;
        packet.generation =
            generation.load(std::memory_order_acquire);
        packet.size = static_cast<std::uint16_t>(size);
        for (int index = 0; index < size; ++index)
        {
            packet.bytes[static_cast<std::size_t>(index)] =
                bytes[index];
        }

        writePosition.store(
            write + 1, std::memory_order_release);
        return true;
    }

    bool dequeue(Packet& packet) noexcept
    {
        const auto read =
            readPosition.load(std::memory_order_relaxed);
        if (read == writePosition.load(
                        std::memory_order_acquire))
        {
            return false;
        }

        packet = queue[read & (kQueueCapacity - 1)];
        readPosition.store(
            read + 1, std::memory_order_release);
        return true;
    }

    void releaseOutputNotes()
    {
        notePolicy.releaseUsedChannels([this](const auto& bytes) {
            if (output != nullptr) output->sendMessageNow(juce::MidiMessage(bytes.data(), static_cast<int>(bytes.size())));
        }, requestedMergeKeys.load(std::memory_order_acquire));
        activeMergeKeys.store(notePolicy.isMerging(), std::memory_order_release);
    }
    template<class Send> bool recoverDroppedMessages(bool& hasPacket, Send&& send)
    {
        const auto dropped = droppedMessageCount.load(std::memory_order_acquire);
        if (dropped == acknowledgedDrops) return false;
        // Consumer discards the compromised backlog. Producer never blocks or
        // sends driver messages; the worker releases only channels this track used.
        readPosition.store(writePosition.load(std::memory_order_acquire), std::memory_order_release);
        hasPacket = false;
        notePolicy.releaseUsedChannels(std::forward<Send>(send), requestedMergeKeys.load(std::memory_order_acquire));
        activeMergeKeys.store(notePolicy.isMerging(), std::memory_order_release);
        acknowledgedDrops = dropped; recoveryCount.fetch_add(1, std::memory_order_relaxed); return true;
    }

    void run() override
    {
        Packet packet;
        bool hasPacket = false;

        while (!threadShouldExit())
        {
            if (droppedMessageCount.load(std::memory_order_acquire) != acknowledgedDrops)
            {
                const juce::ScopedLock sl(outputLock);
                recoverDroppedMessages(hasPacket, [this](const auto& bytes) {
                    if (output != nullptr && connected.load(std::memory_order_acquire)) output->sendMessageNow(juce::MidiMessage(bytes.data(), static_cast<int>(bytes.size())));
                });
            }
            if (!hasPacket)
                hasPacket = dequeue(packet);

            if (!hasPacket)
            {
                const bool active =
                    connected.load(std::memory_order_relaxed);
                wait(active ? 1 : 20);
                continue;
            }

            const auto currentGeneration =
                generation.load(std::memory_order_acquire);
            if (!connected.load(std::memory_order_acquire)
                || packet.generation != currentGeneration)
            {
                hasPacket = false;
                continue;
            }

            const double nowMs =
                juce::Time::getMillisecondCounterHiRes();
            const double remainingMs =
                packet.eventTimeMs - nowMs;
            if (remainingMs > 0.75)
            {
                wait(juce::jlimit(
                    1,
                    20,
                    static_cast<int>(
                        std::floor(remainingMs))));
                continue;
            }

            {
                const juce::ScopedLock sl(outputLock);
                if (output != nullptr
                    && connected.load(
                        std::memory_order_acquire)
                    && packet.generation
                        == generation.load(
                            std::memory_order_acquire))
                {
                    const bool merge=requestedMergeKeys.load(std::memory_order_acquire);
                    if(policyGeneration!=packet.generation){notePolicy.reset(merge);policyGeneration=packet.generation;}
                    const bool send=notePolicy.accept(packet.bytes.data(),static_cast<int>(packet.size),merge);
                    activeMergeKeys.store(notePolicy.isMerging(),std::memory_order_release);
                    if(send)output->sendMessageNow(juce::MidiMessage(packet.bytes.data(),static_cast<int>(packet.size)));
                }
            }

            hasPacket = false;
        }
    }

    MIDIOutputNotePolicy notePolicy;
    std::uint32_t policyGeneration=0, acknowledgedDrops=0;
    std::atomic<std::uint32_t> recoveryCount{0};
    std::array<Packet, kQueueCapacity> queue {};
    std::atomic<std::uint32_t> writePosition { 0 };
    std::atomic<std::uint32_t> readPosition { 0 };
    std::atomic<std::uint32_t> generation { 1 };
    std::atomic<std::uint32_t> droppedMessageCount { 0 };
    std::atomic<std::uint32_t> oversizedMessageCount { 0 };
    std::atomic<bool> connected { false };
    std::atomic<bool> requestedMergeKeys{false},activeMergeKeys{false};
    mutable juce::CriticalSection outputLock;
    std::unique_ptr<juce::MidiOutput> output;
    juce::String outputDeviceName;
};

juce::var TrackMIDIOutputDispatcher::regression()
{
    auto dispatcher = std::make_unique<TrackMIDIOutputDispatcher>(); dispatcher->connected.store(true); dispatcher->setMergeKeys(true);
    const std::array<std::uint8_t,3> note{0x92,60,100}, off{0x82,60,0}, other{0x97,61,100};
    dispatcher->notePolicy.accept(note.data(),3,true);dispatcher->notePolicy.accept(note.data(),3,true);dispatcher->notePolicy.accept(other.data(),3,true);
    bool bounded=!dispatcher->mergePending(); for(std::uint32_t i=0;i<kQueueCapacity;++i)bounded=dispatcher->enqueueMessage(note.data(),3,static_cast<double>(i))&&bounded;
    bounded=!dispatcher->enqueueMessage(off.data(),3,999)&&dispatcher->droppedMessageCount.load()==1&&bounded;
    std::vector<std::array<std::uint8_t,3>> sent; bool hasPacket=true;
    const bool recovered=dispatcher->recoverDroppedMessages(hasPacket,[&](const auto& bytes){sent.push_back(bytes);});
    bool channels=sent.size()==8;for(size_t i=0;i<sent.size();++i)channels=channels&&sent[i][0]==(i<4?0xb2:0xb7)&&sent[i][1]==std::array<int,4>{64,66,120,123}[i%4]&&sent[i][2]==0;
    Packet packet;const bool discarded=!hasPacket&&!dispatcher->dequeue(packet)&&dispatcher->notePolicy.isIdle();
    bool resumed=dispatcher->enqueueMessage(note.data(),3,1000)&&dispatcher->dequeue(packet)&&dispatcher->notePolicy.accept(packet.bytes.data(),packet.size,true)
        &&dispatcher->notePolicy.accept(off.data(),3,true)&&dispatcher->notePolicy.isIdle();
    const auto count=sent.size();resumed=!dispatcher->recoverDroppedMessages(hasPacket,[&](const auto& bytes){sent.push_back(bytes);})&&sent.size()==count&&dispatcher->recoveryCount.load()==1&&resumed;
    // Exercise wrap-around and repeated recovery without an OS MIDI device.
    for(int cycle=0;cycle<4;++cycle){for(std::uint32_t i=0;i<kQueueCapacity;++i)bounded=dispatcher->enqueueMessage(note.data(),3,0)&&bounded;bounded=!dispatcher->enqueueMessage(off.data(),3,0)&&bounded;dispatcher->recoverDroppedMessages(hasPacket,[](const auto&){});}
    juce::MidiBuffer stopMessages;stopMessages.addEvent(juce::MidiMessage::controllerEvent(3,66,0),0);stopMessages.addEvent(juce::MidiMessage::noteOn(3,60,.8f),1);
    dispatcher->enqueueBuffer(stopMessages,48000,true);const bool resetFilter=dispatcher->dequeue(packet)&&packet.bytes[0]==0xb2&&packet.bytes[1]==66&&packet.bytes[2]==0&&!dispatcher->dequeue(packet);
    dispatcher->connected.store(false);auto* result=new juce::DynamicObject();result->setProperty("stoppedRouteReleasesSostenuto",resetFilter);result->setProperty("plugin","Hardware MIDI bounded queue recovery");result->setProperty("boundedProducerAndWrap",bounded);result->setProperty("affectedChannelPedalsAndPanic",channels);result->setProperty("compromisedBacklogDiscarded",recovered&&discarded);result->setProperty("newNotesResumeAndRecoveryIsOnce",resumed);result->setProperty("diagnostics",dispatcher->diagnostics());result->setProperty("externalDeviceBehavior","not_asserted");result->setProperty("pass",bounded&&channels&&recovered&&discarded&&resumed&&resetFilter);return result;
}
juce::var TrackProcessor::runMIDIOutputQueueRegression(){return TrackMIDIOutputDispatcher::regression();}
juce::var TrackProcessor::getMIDIOutputDiagnostics() const {return midiOutputDispatcher?midiOutputDispatcher->diagnostics():juce::var();}

static bool isBuiltInInstrumentProcessor(const juce::AudioProcessor* processor)
{
    if (processor == nullptr)
        return false;

    if (const auto* rack = dynamic_cast<const OpenStudioFXRack*>(processor)) return rack->containsInstrument();
    // Display names allocate JUCE strings and can take the process heap lock.
    // This predicate also runs on audio workers, so use native identity only.
    return dynamic_cast<const OpenStudioPianoInstrument*>(processor) != nullptr
        || dynamic_cast<const OpenStudioDrumInstrument*>(processor) != nullptr
        || dynamic_cast<const OpenStudioBasicSynthInstrument*>(processor) != nullptr
        || dynamic_cast<const OpenStudioCleanGuitarInstrument*>(processor) != nullptr;
}

static bool hasInternalAuditionSourceActive(
    const std::vector<std::shared_ptr<juce::AudioProcessor>>* processors)
{
    if (processors == nullptr)
        return false;

    for (const auto& processor : *processors)
    {
        if (auto* rack = dynamic_cast<OpenStudioNAMRack*>(processor.get()))
            if (rack->hasAuditionSourceActive())
                return true;
    }

    return false;
}

#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
// Explicit diagnostic builds only; never used by ordinary recording.
static void logToDisk(const juce::String& msg)
{
    auto f = AppPaths::diagnostics().getChildFile("debug_log.txt");
    f.getParentDirectory().createDirectory();
    f.appendText(juce::Time::getCurrentTime().toString(true, true) + ": " + msg + "\n");
}
#endif

static int getSafeHostedPluginBlockSize(int requestedBlockSize,
                                       const juce::AudioProcessor* processor = nullptr)
{
    // Native NAM supports the actual host block size. Preparing its zero-latency
    // cabinet convolution for 512 while processing eight samples repeats a
    // 1024-point head FFT every callback. Keep the compatibility reserve for
    // other hosted processors; this choice runs only during preparation.
    if (requestedBlockSize > 0 && dynamic_cast<const OpenStudioNAMRack*>(processor) != nullptr)
        return requestedBlockSize;
    return juce::jmax(kMinimumHostedPluginBlockSize,
                      requestedBlockSize > 0 ? requestedBlockSize : kMinimumHostedPluginBlockSize);
}

static float polyBlep(float phase, float phaseDelta)
{
    if (phaseDelta <= 0.0f)
        return 0.0f;

    if (phase < phaseDelta)
    {
        const float t = phase / phaseDelta;
        return t + t - t * t - 1.0f;
    }

    if (phase > 1.0f - phaseDelta)
    {
        const float t = (phase - 1.0f) / phaseDelta;
        return t * t + t + t + 1.0f;
    }

    return 0.0f;
}

static float polyBlepSaw(float phase, float phaseDelta)
{
    return (2.0f * phase - 1.0f) - polyBlep(phase, phaseDelta);
}

static float polyBlepSquare(float phase, float phaseDelta, float pulseWidth)
{
    const float clampedPulseWidth = juce::jlimit(0.08f, 0.92f, pulseWidth);
    float value = phase < clampedPulseWidth ? 1.0f : -1.0f;
    value += polyBlep(phase, phaseDelta);

    float fallingPhase = phase - clampedPulseWidth;
    if (fallingPhase < 0.0f)
        fallingPhase += 1.0f;
    value -= polyBlep(fallingPhase, phaseDelta);
    return value;
}

static float cubicInterpolate(float a, float b, float c, float d, float frac)
{
    const float p = (d - c) - (a - b);
    const float q = (a - b) - p;
    const float r = c - a;
    return ((p * frac + q) * frac + r) * frac + b;
}

static float fastNoise(int sampleAge, int note)
{
    const float x = static_cast<float>(sampleAge * 1103515245u + note * 12345u);
    return std::sin(x * 0.0000137f) * std::sin(x * 0.000091f);
}

static float getDrumBaseFrequency(int note)
{
    switch (note)
    {
        case 35:
        case 36: return 52.0f;
        case 37:
        case 38:
        case 40: return 190.0f;
        case 41: return 82.0f;
        case 43: return 98.0f;
        case 45: return 123.0f;
        case 47: return 146.0f;
        case 48: return 164.0f;
        case 50: return 196.0f;
        default: return 440.0f;
    }
}

static float getDrumDecaySeconds(int note)
{
    switch (note)
    {
        case 35:
        case 36: return 0.42f;
        case 37:
        case 38:
        case 40: return 0.24f;
        case 42: return 0.055f;
        case 44: return 0.09f;
        case 46: return 0.62f;
        case 49:
        case 52:
        case 55:
        case 57: return 1.55f;
        case 51:
        case 53:
        case 59: return 1.15f;
        default: return note >= 41 && note <= 50 ? 0.42f : 0.28f;
    }
}

static void computePanLawGains(PanLaw panLaw, float pan, float volumeGain,
                               float& leftGain, float& rightGain)
{
    const float clampedPan = juce::jlimit(-1.0f, 1.0f, pan);
    const float normalizedPan = (clampedPan + 1.0f) * 0.5f;
    const float panAngle = (clampedPan + 1.0f) * juce::MathConstants<float>::pi / 4.0f;

    switch (panLaw)
    {
        case PanLaw::Minus4_5dB:
        {
            const float cpL = std::cos(panAngle);
            const float cpR = std::sin(panAngle);
            const float linL = 1.0f - normalizedPan;
            const float linR = normalizedPan;
            leftGain = (cpL + linL) * 0.5f * volumeGain;
            rightGain = (cpR + linR) * 0.5f * volumeGain;
            break;
        }
        case PanLaw::Minus6dB:
        {
            leftGain = (1.0f - normalizedPan) * volumeGain;
            rightGain = normalizedPan * volumeGain;
            break;
        }
        case PanLaw::Linear:
        {
            leftGain = juce::jmin(1.0f, 1.0f - clampedPan) * volumeGain;
            rightGain = juce::jmin(1.0f, 1.0f + clampedPan) * volumeGain;
            break;
        }
        case PanLaw::ConstantPower:
        default:
        {
            leftGain = std::cos(panAngle) * volumeGain;
            rightGain = std::sin(panAngle) * volumeGain;
            break;
        }
    }
}

static float backendWidthToPercent(float backendWidth)
{
    return juce::jlimit(0.0f, 200.0f, (juce::jlimit(-1.0f, 1.0f, backendWidth) + 1.0f) * 100.0f);
}

static float widthPercentToBackend(float widthPercent)
{
    return juce::jlimit(-1.0f, 1.0f, (juce::jlimit(0.0f, 200.0f, widthPercent) / 100.0f) - 1.0f);
}

static void applyStereoWidthToBuffer(juce::AudioBuffer<float>& buffer,
                                     int bufferChannels,
                                     int numSamples,
                                     float widthPercent)
{
    if (bufferChannels < 2 || std::abs(widthPercent - 100.0f) <= 0.01f)
        return;

    const float widthFactor = widthPercent / 100.0f;
    float* left = buffer.getWritePointer(0);
    float* right = buffer.getWritePointer(1);

    for (int sample = 0; sample < numSamples; ++sample)
    {
        const float mid = (left[sample] + right[sample]) * 0.5f;
        const float side = (left[sample] - right[sample]) * 0.5f;
        left[sample] = mid + side * widthFactor;
        right[sample] = mid - side * widthFactor;
    }
}

void TrackProcessor::registerMIDIInputActivity(
    const juce::MidiMessage& message) noexcept
{
    const auto activity = getMIDIMessageActivity(message);
    if (activity <= 0.0f)
        return;

    const auto now = juce::Time::getMillisecondCounter();
    const auto previousTimestamp = midiInputActivityTimestampMs.load(
        std::memory_order_acquire);
    const auto previousLevel = midiInputActivityLevel.load(
        std::memory_order_acquire);
    const auto decayedPrevious = previousTimestamp == 0
        ? 0.0f
        : decayMIDIActivity(previousLevel, now - previousTimestamp);

    midiInputActivityLevel.store(
        juce::jmax(activity, decayedPrevious),
        std::memory_order_release);
    midiInputActivityTimestampMs.store(now, std::memory_order_release);
}

float TrackProcessor::getMIDIInputActivityLevel() const noexcept
{
    const auto timestamp = midiInputActivityTimestampMs.load(
        std::memory_order_acquire);
    if (timestamp == 0)
        return 0.0f;

    const auto level = midiInputActivityLevel.load(std::memory_order_acquire);
    return decayMIDIActivity(
        level,
        juce::Time::getMillisecondCounter() - timestamp);
}

TrackProcessor::TrackProcessor()
     : AudioProcessor (BusesProperties()
                       .withInput  ("Input",  juce::AudioChannelSet::stereo(), true)
                       .withOutput ("Output", juce::AudioChannelSet::stereo(), true)),
       midiOutputDispatcher(
           std::make_unique<TrackMIDIOutputDispatcher>())
{
    // Give the inline Channel Strip EQ its own explicit six-band contract.
    // OpenStudioEQ's plug-in defaults are an eight-band layout, so relying on them
    // made the strip's HPF/LPF labels disagree with the filters that actually
    // ran until a user moved each control at least once.
    static constexpr std::array<float, channelStripEQBandCount> stripFrequencies {
        80.0f, 200.0f, 1000.0f, 3000.0f, 8000.0f, 18000.0f
    };
    static constexpr std::array<float, channelStripEQBandCount> stripQ {
        0.707f, 0.707f, 1.0f, 1.0f, 0.707f, 0.707f
    };
    for (int bandIndex = 0; bandIndex < channelStripEQBandCount; ++bandIndex)
    {
        auto& band = channelStripEQ.bands[static_cast<size_t>(bandIndex)];
        band.type.store(
            static_cast<float>(
                bandIndex == 0
                    ? OpenStudioEQ::FilterType::LowCut
                    : bandIndex == channelStripEQBandCount - 1
                        ? OpenStudioEQ::FilterType::HighCut
                        : OpenStudioEQ::FilterType::Bell),
            std::memory_order_relaxed);
        band.freq.store(stripFrequencies[static_cast<size_t>(bandIndex)],
                        std::memory_order_relaxed);
        band.gain.store(0.0f, std::memory_order_relaxed);
        band.q.store(stripQ[static_cast<size_t>(bandIndex)],
                     std::memory_order_relaxed);
        band.enabled.store(0.0f, std::memory_order_relaxed);
    }
    for (int bandIndex = channelStripEQBandCount;
         bandIndex < OpenStudioEQ::numBands;
         ++bandIndex)
    {
        channelStripEQ.bands[static_cast<size_t>(bandIndex)].enabled.store(
            0.0f, std::memory_order_relaxed);
    }
    widthAutomation.setDefaultValue(widthPercentToBackend(stereoWidth.load(std::memory_order_relaxed)));
    preFXVolumeAutomation.setDefaultValue(0.0f);
    preFXPanAutomation.setDefaultValue(0.0f);
    preFXWidthAutomation.setDefaultValue(0.0f);
    trimVolumeAutomation.setDefaultValue(0.0f);
    muteAutomation.setDefaultValue(0.0f);
    muteAutomation.setInterpolation(AutomationInterpolation::Discrete);
    midiVelocityScaleAutomation.setDefaultValue(1.0f);
    midiPitchBendAutomation.setDefaultValue(0.0f);
    midiChannelPressureAutomation.setDefaultValue(0.0f);
    publishPluginAutomationRoutes(
        std::make_shared<const PluginAutomationRouteSnapshot>());
    publishMIDICCAutomationRoutes(
        std::make_shared<const MIDICCAutomationRouteSnapshot>());
    for (size_t channel = 0; channel < midiNoteCurrentlyActive.size(); ++channel)
    {
        for (size_t note = 0; note < midiNoteCurrentlyActive[channel].size(); ++note)
        {
            midiNoteCurrentlyActive[channel][note].store(false, std::memory_order_relaxed);
            midiNoteLastOnMs[channel][note].store(0, std::memory_order_relaxed);
            midiNoteLastOffMs[channel][note].store(0, std::memory_order_relaxed);
            midiNoteLastVelocity[channel][note].store(0, std::memory_order_relaxed);
        }
    }
    publishRealtimeStateSnapshots();
    startTimer(kRealtimeFXTailTimerMilliseconds);
}

TrackProcessor::~TrackProcessor()
{
    stopTimer();
    parallelNAMGraphCandidateGeneration.store(0, std::memory_order_release);
    hasEmptyRealtimeGraphForAudio.store(false, std::memory_order_release);
    hasScheduledMIDIClipsForAudio.store(
        false, std::memory_order_release);
    scheduledMIDIClipsForAudio.store(
        nullptr, std::memory_order_seq_cst);
    realtimeGraphSnapshotForAudio.store(
        nullptr, std::memory_order_seq_cst);
    pluginAutomationSnapshotForAudio.store(
        nullptr, std::memory_order_seq_cst);
    midiCCAutomationSnapshotForAudio.store(
        nullptr, std::memory_order_seq_cst);
    fallbackSamplerSampleForAudio.store(
        nullptr, std::memory_order_seq_cst);
    jassert(
        scheduledMIDIAudioReaders.load(
            std::memory_order_seq_cst) == 0);
    jassert(
        realtimeGraphAudioReaders.load(
            std::memory_order_seq_cst) == 0);
    jassert(
        realtimeAuxAudioReaders.load(
            std::memory_order_seq_cst) == 0);
    reclaimRetiredScheduledMIDISnapshots();
    reclaimRetiredRealtimeGraphSnapshots();
    reclaimRetiredRealtimeAuxOwners();
}

std::optional<TrackProcessor::PluginAutomationParameterRef> TrackProcessor::parsePluginAutomationParameterId(const juce::String& parameterId) const
{
    if (parameterId.startsWith("builtin_"))
    {
        const auto suffix = parameterId.substring(8);
        const int firstSeparator = suffix.indexOfChar('_');
        const int secondSeparator = suffix.indexOfChar(firstSeparator + 1, '_');
        if (firstSeparator <= 0 || secondSeparator <= firstSeparator + 1)
            return std::nullopt;

        const auto chain = suffix.substring(0, firstSeparator);
        PluginAutomationParameterRef ref;
        if (chain != "input" && chain != "track")
            return std::nullopt;

        ref.isInputFX = chain == "input";
        ref.fxIndex = suffix.substring(firstSeparator + 1, secondSeparator).getIntValue();
        ref.builtInParamId = juce::URL::removeEscapeChars(suffix.substring(secondSeparator + 1));
        if (ref.fxIndex < 0 || ref.builtInParamId.isEmpty())
            return std::nullopt;
        return ref;
    }

    if (!parameterId.startsWith("plugin_"))
        return std::nullopt;

    auto suffix = parameterId.substring(7);
    auto parts = juce::StringArray::fromTokens(suffix, "_", "");
    PluginAutomationParameterRef ref;

    if (parts.size() == 3 && parts[0] == "instrument" && parts[1] == "0")
    {
        ref.fxIndex = -1; // Dedicated instrument slot, separate from track FX.
        ref.paramIndex = parts[2].getIntValue();
        return ref.paramIndex >= 0 ? std::optional<PluginAutomationParameterRef>(ref) : std::nullopt;
    }
    if (parts.size() == 3 && (parts[0] == "input" || parts[0] == "track"))
    {
        ref.isInputFX = parts[0] == "input";
        ref.fxIndex = parts[1].getIntValue();
        ref.paramIndex = parts[2].getIntValue();
    }
    else if (parts.size() == 2)
    {
        ref.fxIndex = parts[0].getIntValue();
        ref.paramIndex = parts[1].getIntValue();

        const bool hasInputFx = ref.fxIndex >= 0 && ref.fxIndex < getNumInputFX();
        const bool hasTrackFx = ref.fxIndex >= 0 && ref.fxIndex < getNumTrackFX();
        if (hasInputFx == hasTrackFx)
            return std::nullopt;
        ref.isInputFX = hasInputFx;
    }
    else
    {
        return std::nullopt;
    }

    if (ref.fxIndex < 0 || ref.paramIndex < 0)
        return std::nullopt;

    return ref;
}

std::shared_ptr<TrackProcessor::PluginAutomationRoute> TrackProcessor::findPluginAutomationRoute(const juce::String& parameterId) const
{
    auto snapshot = std::atomic_load_explicit(&pluginAutomationSnapshot, std::memory_order_acquire);
    if (!snapshot)
        return nullptr;

    for (const auto& route : *snapshot)
    {
        if (route && route->parameterId == parameterId)
            return route;
    }

    return nullptr;
}

std::shared_ptr<TrackProcessor::PluginAutomationRoute>
TrackProcessor::clonePluginAutomationRoute(
    const PluginAutomationRoute& source)
{
    auto clone = std::make_shared<PluginAutomationRoute>();
    clone->parameterId = source.parameterId;
    clone->isInputFX = source.isInputFX;
    clone->fxIndex = source.fxIndex;
    clone->targetProcessor = source.targetProcessor;
    clone->paramIndex = source.paramIndex;
    clone->parameterMeaning = source.parameterMeaning;
    clone->referenceGeneration = source.referenceGeneration;
    clone->editorState = source.editorState;
    clone->builtInParamId = source.builtInParamId;
    clone->builtInMinimum = source.builtInMinimum;
    clone->builtInMaximum = source.builtInMaximum;
    clone->builtInDiscrete = source.builtInDiscrete;
    clone->builtInCurve = source.builtInCurve;
    clone->automation = source.automation;
    clone->lastAppliedValue.store(
        source.lastAppliedValue.load(std::memory_order_acquire),
        std::memory_order_relaxed);
    return clone;
}

void TrackProcessor::publishPluginAutomationRoutes(
    std::shared_ptr<const PluginAutomationRouteSnapshot> snapshot)
{
    const bool hasRoutes = snapshot != nullptr && !snapshot->empty();
    const juce::ScopedLock publicationGuard(
        realtimeAuxPublicationLock);
    reclaimRetiredRealtimeAuxOwners();
    const auto previous = std::atomic_load_explicit(
        &pluginAutomationSnapshot,
        std::memory_order_acquire);
    {
        const juce::ScopedLock retirementGuard(
            realtimeAuxRetirementLock);
        if (previous != nullptr
            && previous.get() != snapshot.get())
        {
            retiredRealtimeAuxOwners.push_back(
                std::static_pointer_cast<const void>(
                    previous));
        }
        std::atomic_store_explicit(
            &pluginAutomationSnapshot,
            snapshot,
            std::memory_order_release);
        pluginAutomationSnapshotForAudio.store(
            snapshot.get(),
            std::memory_order_seq_cst);
    }
    hasPublishedPluginAutomationRoutes.store(hasRoutes, std::memory_order_release);
}

void TrackProcessor::remapPluginAutomationRoutesForReorder(
    bool isInputFX, int fromIndex, int toIndex)
{
    const juce::ScopedLock routeGuard(pluginAutomationRouteLock);
    const auto snapshot = std::atomic_load_explicit(
        &pluginAutomationSnapshot, std::memory_order_acquire);
    if (snapshot == nullptr || snapshot->empty())
        return;

    auto nextSnapshot = std::make_shared<PluginAutomationRouteSnapshot>();
    nextSnapshot->reserve(snapshot->size());
    for (const auto& route : *snapshot)
    {
        if (route == nullptr)
        {
            nextSnapshot->push_back(route);
            continue;
        }

        // Route objects already visible to the callback are immutable. Clone
        // before changing Strings or indices so the old reader epoch remains
        // race-free until retirement.
        auto nextRoute = clonePluginAutomationRoute(*route);
        if (route->fxIndex < 0 || route->isInputFX != isInputFX)
        {
            nextSnapshot->push_back(std::move(nextRoute));
            continue;
        }

        int mappedIndex = route->fxIndex;
        if (mappedIndex == fromIndex)
            mappedIndex = toIndex;
        else if (fromIndex < toIndex
                 && mappedIndex > fromIndex
                 && mappedIndex <= toIndex)
            --mappedIndex;
        else if (fromIndex > toIndex
                 && mappedIndex >= toIndex
                 && mappedIndex < fromIndex)
            ++mappedIndex;

        nextRoute->fxIndex = mappedIndex;
        const auto chain = isInputFX ? "input" : "track";
        nextRoute->parameterId = nextRoute->builtInParamId.isNotEmpty()
            ? "builtin_" + juce::String(chain) + "_" + juce::String(mappedIndex)
                + "_" + juce::URL::addEscapeChars(nextRoute->builtInParamId, true)
            : "plugin_" + juce::String(chain) + "_" + juce::String(mappedIndex)
                + "_" + juce::String(nextRoute->paramIndex);
        nextRoute->lastAppliedValue.store(
            std::numeric_limits<float>::quiet_NaN(),
            std::memory_order_release);
        nextSnapshot->push_back(std::move(nextRoute));
    }

    publishPluginAutomationRoutes(
        std::static_pointer_cast<const PluginAutomationRouteSnapshot>(nextSnapshot));
}

void TrackProcessor::remapPluginAutomationRoutesForRemoval(
    bool isInputFX, int removedIndex)
{
    const juce::ScopedLock routeGuard(pluginAutomationRouteLock);
    const auto snapshot = std::atomic_load_explicit(
        &pluginAutomationSnapshot, std::memory_order_acquire);
    if (snapshot == nullptr || snapshot->empty())
        return;

    auto nextSnapshot = std::make_shared<PluginAutomationRouteSnapshot>();
    nextSnapshot->reserve(snapshot->size());
    for (const auto& route : *snapshot)
    {
        if (route == nullptr)
        {
            nextSnapshot->push_back(route);
            continue;
        }
        if (route->isInputFX == isInputFX
            && route->fxIndex == removedIndex)
            continue;

        auto nextRoute = clonePluginAutomationRoute(*route);

        if (removedIndex >= 0 && route->isInputFX == isInputFX
            && route->fxIndex > removedIndex)
        {
            --nextRoute->fxIndex;
            const auto chain = isInputFX ? "input" : "track";
            nextRoute->parameterId = nextRoute->builtInParamId.isNotEmpty()
                ? "builtin_" + juce::String(chain) + "_" + juce::String(nextRoute->fxIndex)
                    + "_" + juce::URL::addEscapeChars(nextRoute->builtInParamId, true)
                : "plugin_" + juce::String(chain) + "_" + juce::String(nextRoute->fxIndex)
                    + "_" + juce::String(nextRoute->paramIndex);
            nextRoute->lastAppliedValue.store(
                std::numeric_limits<float>::quiet_NaN(),
                std::memory_order_release);
        }
        nextSnapshot->push_back(std::move(nextRoute));
    }

    publishPluginAutomationRoutes(
        std::static_pointer_cast<const PluginAutomationRouteSnapshot>(nextSnapshot));
}

std::shared_ptr<TrackProcessor::PluginAutomationRoute> TrackProcessor::getOrCreatePluginAutomationRoute(const juce::String& parameterId)
{
    if (auto existing = findPluginAutomationRoute(parameterId))
        return existing;

    auto parsed = parsePluginAutomationParameterId(parameterId);
    if (!parsed.has_value())
        return nullptr;

    const auto parsedRef = *parsed;
    auto route = std::make_shared<PluginAutomationRoute>();
    route->parameterId = parameterId;
    route->isInputFX = parsedRef.isInputFX;
    route->fxIndex = parsedRef.fxIndex;
    route->paramIndex = parsedRef.paramIndex;
    route->builtInParamId = parsedRef.builtInParamId;

    const bool validRoute = route->fxIndex < 0 ? instrumentPlugin != nullptr : route->isInputFX
        ? route->fxIndex < getNumInputFX()
        : route->fxIndex < getNumTrackFX();
    if (!validRoute)
        return nullptr;

    auto* processor = route->fxIndex < 0 ? instrumentPlugin.get() : route->isInputFX
        ? getInputFXProcessor(route->fxIndex)
        : getTrackFXProcessor(route->fxIndex);
    route->targetProcessor = processor;
    if (auto capture = pluginParameterCaptures.find(processor); capture != pluginParameterCaptures.end())
        route->editorState = capture->second->stateFor(route->paramIndex);
    if (route->builtInParamId.isNotEmpty())
    {
        OpenStudioBuiltInAutomationDescriptor descriptor;
        if (! getOpenStudioBuiltInAutomationDescriptor(processor, route->builtInParamId, descriptor))
            return nullptr;
        route->builtInMinimum = descriptor.minimum;
        route->builtInMaximum = descriptor.maximum;
        route->builtInDiscrete = descriptor.discrete;
        route->builtInCurve = descriptor.curve;
        route->automation->setDefaultValue(
            openStudioBuiltInValueToNormalized(
                descriptor, descriptor.currentValue));
    }
    else if (processor != nullptr && route->paramIndex >= 0
             && route->paramIndex < processor->getParameters().size())
    {
        const auto* parameter = processor->getParameters()[route->paramIndex];
        if (parameter == nullptr || !parameter->isAutomatable()
            || (static_cast<int>(parameter->getCategory()) >> 16) == 2)
            return nullptr;
        route->builtInDiscrete = parameter != nullptr && parameter->isDiscrete();
        route->parameterMeaning = pluginParameterMeaning(processor, route->paramIndex);
        getOpenStudioCLAPParameterReferenceGeneration(processor, route->paramIndex, route->referenceGeneration);
    }
    else
        return nullptr;
    // Switches and enum choices hold their value until the next point. Rounding
    // a linear ramp would switch early and visit unintended intermediate modes.
    if (route->builtInDiscrete)
        route->automation->setInterpolation(AutomationInterpolation::Discrete);

    const juce::ScopedLock sl(pluginAutomationRouteLock);
    if (auto existing = findPluginAutomationRoute(parameterId))
        return existing;

    auto snapshot = std::atomic_load_explicit(&pluginAutomationSnapshot, std::memory_order_acquire);
    auto nextSnapshot = std::make_shared<PluginAutomationRouteSnapshot>();
    if (snapshot)
        *nextSnapshot = *snapshot;
    nextSnapshot->push_back(route);
    publishPluginAutomationRoutes(
        std::static_pointer_cast<const PluginAutomationRouteSnapshot>(nextSnapshot));
    return route;
}

std::optional<int> TrackProcessor::parseMIDICCAutomationParameterId(const juce::String& parameterId)
{
    if (!parameterId.startsWith("midi_cc_"))
        return std::nullopt;

    const int controller = parameterId.substring(8).getIntValue();
    if (controller < 0 || controller > 127)
        return std::nullopt;
    return controller;
}

std::shared_ptr<TrackProcessor::MIDICCAutomationRoute> TrackProcessor::findMIDICCAutomationRoute(const juce::String& parameterId) const
{
    auto snapshot = std::atomic_load_explicit(&midiCCAutomationSnapshot, std::memory_order_acquire);
    if (!snapshot)
        return nullptr;

    for (const auto& route : *snapshot)
        if (route && route->parameterId == parameterId)
            return route;

    return nullptr;
}

void TrackProcessor::publishMIDICCAutomationRoutes(
    std::shared_ptr<const MIDICCAutomationRouteSnapshot> snapshot)
{
    const bool hasRoutes = snapshot != nullptr && !snapshot->empty();
    const juce::ScopedLock publicationGuard(
        realtimeAuxPublicationLock);
    reclaimRetiredRealtimeAuxOwners();
    const auto previous = std::atomic_load_explicit(
        &midiCCAutomationSnapshot,
        std::memory_order_acquire);
    {
        const juce::ScopedLock retirementGuard(
            realtimeAuxRetirementLock);
        if (previous != nullptr
            && previous.get() != snapshot.get())
        {
            retiredRealtimeAuxOwners.push_back(
                std::static_pointer_cast<const void>(
                    previous));
        }
        std::atomic_store_explicit(
            &midiCCAutomationSnapshot,
            snapshot,
            std::memory_order_release);
        midiCCAutomationSnapshotForAudio.store(
            snapshot.get(),
            std::memory_order_seq_cst);
    }
    hasPublishedMIDICCAutomationRoutes.store(hasRoutes, std::memory_order_release);
}

std::shared_ptr<TrackProcessor::MIDICCAutomationRoute> TrackProcessor::getOrCreateMIDICCAutomationRoute(const juce::String& parameterId)
{
    if (auto existing = findMIDICCAutomationRoute(parameterId))
        return existing;

    auto controller = parseMIDICCAutomationParameterId(parameterId);
    if (!controller.has_value())
        return nullptr;

    auto route = std::make_shared<MIDICCAutomationRoute>();
    route->parameterId = parameterId;
    route->controller = *controller;
    route->automation->setDefaultValue(0.0f);

    const juce::ScopedLock sl(midiAutomationRouteLock);
    if (auto existing = findMIDICCAutomationRoute(parameterId))
        return existing;

    auto snapshot = std::atomic_load_explicit(&midiCCAutomationSnapshot, std::memory_order_acquire);
    auto nextSnapshot = std::make_shared<MIDICCAutomationRouteSnapshot>();
    if (snapshot)
        *nextSnapshot = *snapshot;
    nextSnapshot->push_back(route);
    publishMIDICCAutomationRoutes(
        std::static_pointer_cast<const MIDICCAutomationRouteSnapshot>(nextSnapshot));
    return route;
}

std::optional<TrackProcessor::AutomationTarget> TrackProcessor::resolveAutomationTarget(const juce::String& parameterId,
                                                                                        bool createIfNeeded)
{
    AutomationTarget target;
    if (parameterId.startsWith("builtin_instrument_0_") && isUsingFallbackInstrument())
    {
        const auto id = juce::URL::removeEscapeChars(parameterId.substring(21));
        for (size_t index = 0; index < fallbackAutomationControls.size(); ++index)
            if (id == fallbackAutomationControls[index].id)
            {
                target.kind = AutomationTarget::Kind::FallbackParameter;
                target.list = &fallbackAutomation[index];
                target.fallbackIndex = static_cast<int>(index);
                if (fallbackAutomationControls[index].discrete)
                    target.list->setInterpolation(AutomationInterpolation::Discrete);
                return target;
            }
        return std::nullopt;
    }
    if (parameterId.startsWith("send_"))
    {
        const auto suffixIndex = parameterId.lastIndexOfChar('_');
        const auto destination = juce::URL::removeEscapeChars(parameterId.substring(5, suffixIndex));
        const auto suffix = parameterId.substring(suffixIndex + 1);
        const auto found = sendAutomationStates.find(destination);
        const bool exists = std::any_of(sends.begin(), sends.end(), [&](const auto& send)
        { return send.destTrackId == destination; });
        if (!exists || found == sendAutomationStates.end())
            return std::nullopt;
        auto* state = found->second.get();
        if (suffix == "level") { target.kind = AutomationTarget::Kind::SendLevel; target.list = &state->level; }
        else if (suffix == "pan") { target.kind = AutomationTarget::Kind::SendPan; target.list = &state->pan; }
        else if (suffix == "mute") { target.kind = AutomationTarget::Kind::SendMute; target.list = &state->mute; }
        else if (suffix == "trim") { target.kind = AutomationTarget::Kind::SendTrim; target.list = &state->trim; }
        else return std::nullopt;
        target.sendAutomation = state;
        return target;
    }
    if (parameterId == "volume")
    {
        target.kind = AutomationTarget::Kind::Volume;
        target.list = &volumeAutomation;
        return target;
    }
    if (parameterId == "pan")
    {
        target.kind = AutomationTarget::Kind::Pan;
        target.list = &panAutomation;
        return target;
    }
    if (parameterId == "width")
    {
        target.kind = AutomationTarget::Kind::Width;
        target.list = &widthAutomation;
        return target;
    }
    if (parameterId == "volume_prefx")
    {
        target.kind = AutomationTarget::Kind::PreFXVolume;
        target.list = &preFXVolumeAutomation;
        return target;
    }
    if (parameterId == "pan_prefx")
    {
        target.kind = AutomationTarget::Kind::PreFXPan;
        target.list = &preFXPanAutomation;
        return target;
    }
    if (parameterId == "width_prefx")
    {
        target.kind = AutomationTarget::Kind::PreFXWidth;
        target.list = &preFXWidthAutomation;
        return target;
    }
    if (parameterId == "trim_volume")
    {
        target.kind = AutomationTarget::Kind::TrimVolume;
        target.list = &trimVolumeAutomation;
        return target;
    }
    if (parameterId == "mute")
    {
        target.kind = AutomationTarget::Kind::Mute;
        target.list = &muteAutomation;
        return target;
    }
    if (parameterId == "midi_velocity_scale")
    {
        target.kind = AutomationTarget::Kind::MIDIVelocityScale;
        target.list = &midiVelocityScaleAutomation;
        return target;
    }
    if (parameterId == "midi_pitch_bend")
    {
        target.kind = AutomationTarget::Kind::MIDIPitchBend;
        target.list = &midiPitchBendAutomation;
        return target;
    }
    if (parameterId == "midi_channel_pressure")
    {
        target.kind = AutomationTarget::Kind::MIDIChannelPressure;
        target.list = &midiChannelPressureAutomation;
        return target;
    }

    auto midiCCRoute = createIfNeeded ? getOrCreateMIDICCAutomationRoute(parameterId) : findMIDICCAutomationRoute(parameterId);
    if (midiCCRoute)
    {
        target.kind = AutomationTarget::Kind::MIDICC;
        target.list = midiCCRoute->automation.get();
        target.midiCC = midiCCRoute->controller;
        return target;
    }

    auto route = createIfNeeded ? getOrCreatePluginAutomationRoute(parameterId) : findPluginAutomationRoute(parameterId);
    if (!route)
        return std::nullopt;

    target.kind = AutomationTarget::Kind::PluginParameter;
    target.list = route->automation.get();
    target.isInputFX = route->isInputFX;
    target.fxIndex = route->fxIndex;
    target.paramIndex = route->paramIndex;
    target.builtInParamId = route->builtInParamId;
    return target;
}

float TrackProcessor::getAutomationDefaultValue(const AutomationTarget& target) const
{
    switch (target.kind)
    {
        case AutomationTarget::Kind::Volume:
            return getVolume();
        case AutomationTarget::Kind::Pan:
            return getPan();
        case AutomationTarget::Kind::Width:
            return widthPercentToBackend(getStereoWidth());
        case AutomationTarget::Kind::PreFXVolume:
        case AutomationTarget::Kind::PreFXPan:
        case AutomationTarget::Kind::PreFXWidth:
            return 0.0f;
        case AutomationTarget::Kind::TrimVolume:
            return getTrimVolume();
        case AutomationTarget::Kind::Mute:
            return getMute() ? 1.0f : 0.0f;
        case AutomationTarget::Kind::SendLevel:
        case AutomationTarget::Kind::SendPan:
        case AutomationTarget::Kind::SendMute:
        case AutomationTarget::Kind::SendTrim:
            return target.list->getDefaultValue();
        case AutomationTarget::Kind::FallbackParameter:
        {
            const auto& control = fallbackAutomationControls[static_cast<size_t>(target.fallbackIndex)];
            return juce::jlimit(0.0f, 1.0f, (getFallbackInstrumentParam(control.id) - control.minimum)
                / (control.maximum - control.minimum));
        }
        case AutomationTarget::Kind::MIDIVelocityScale:
            return 1.0f;
        case AutomationTarget::Kind::MIDIPitchBend:
        case AutomationTarget::Kind::MIDIChannelPressure:
        case AutomationTarget::Kind::MIDICC:
            return 0.0f;
        case AutomationTarget::Kind::PluginParameter:
        {
            const juce::AudioProcessor* processor = nullptr;
            if (target.isInputFX)
            {
                if (target.fxIndex >= 0 && target.fxIndex < getNumInputFX())
                    processor = getInputFXProcessor(target.fxIndex);
            }
            else
            {
                if (target.fxIndex < 0) processor = getInstrument();
                else if (target.fxIndex < getNumTrackFX())
                    processor = getTrackFXProcessor(target.fxIndex);
            }

            if (processor == nullptr)
                return 0.0f;

            if (target.builtInParamId.isNotEmpty())
            {
                OpenStudioBuiltInAutomationDescriptor descriptor;
                if (! getOpenStudioBuiltInAutomationDescriptor(
                        const_cast<juce::AudioProcessor*>(processor),
                        target.builtInParamId,
                        descriptor))
                {
                    return 0.0f;
                }
                return openStudioBuiltInValueToNormalized(
                    descriptor, descriptor.currentValue);
            }

            const auto& params = processor->getParameters();
            if (target.paramIndex < 0 || target.paramIndex >= params.size() || params[target.paramIndex] == nullptr)
                return 0.0f;

            return params[target.paramIndex]->getValue();
        }
        default:
            return 0.0f;
    }
}

bool TrackProcessor::hasPluginAutomation() const
{
    if (isUsingFallbackInstrument())
        for (const auto& lane : fallbackAutomation)
            if (lane.hasPlaybackData() && lane.shouldPlaybackForRead())
                return true;
    if (!hasPublishedPluginAutomationRoutes.load(std::memory_order_acquire))
        return false;

    const ScopedTrackRealtimeReader readGuard(
        realtimeAuxAudioReaders);
    const auto* const snapshot =
        pluginAutomationSnapshotForAudio.load(
            std::memory_order_seq_cst);
    if (snapshot == nullptr)
        return false;

    for (const auto& route : *snapshot)
        if (route && route->automation && route->automation->hasPlaybackData()
            && route->automation->shouldPlaybackForRead())
            return true;

    return false;
}

bool TrackProcessor::hasMIDIAutomation() const
{
    if (midiVelocityScaleAutomation.shouldPlaybackForRead() && midiVelocityScaleAutomation.hasPlaybackData())
        return true;
    if (midiPitchBendAutomation.shouldPlaybackForRead() && midiPitchBendAutomation.hasPlaybackData())
        return true;
    if (midiChannelPressureAutomation.shouldPlaybackForRead() && midiChannelPressureAutomation.hasPlaybackData())
        return true;

    if (!hasPublishedMIDICCAutomationRoutes.load(std::memory_order_acquire))
        return false;

    const ScopedTrackRealtimeReader readGuard(
        realtimeAuxAudioReaders);
    const auto* const snapshot =
        midiCCAutomationSnapshotForAudio.load(
            std::memory_order_seq_cst);
    if (snapshot == nullptr)
        return false;

    for (const auto& route : *snapshot)
        if (route && route->automation && route->automation->hasPlaybackData()
            && route->automation->shouldPlaybackForRead())
            return true;

    return false;
}

bool TrackProcessor::shouldApplyAutomation(const AutomationList& automation) const
{
    return forceAutomationReadDuringProcessing.load(std::memory_order_relaxed)
        ? automation.shouldPlaybackForRead()
        : automation.shouldPlayback();
}

void TrackProcessor::resetAutomationTouchState()
{
    volumeAutomation.resetTouchAndLatch();
    panAutomation.resetTouchAndLatch();
    widthAutomation.resetTouchAndLatch();
    preFXVolumeAutomation.resetTouchAndLatch();
    preFXPanAutomation.resetTouchAndLatch();
    preFXWidthAutomation.resetTouchAndLatch();
    trimVolumeAutomation.resetTouchAndLatch();
    muteAutomation.resetTouchAndLatch();
    midiVelocityScaleAutomation.resetTouchAndLatch();
    midiPitchBendAutomation.resetTouchAndLatch();
    midiChannelPressureAutomation.resetTouchAndLatch();
    for (auto& list : fallbackAutomation)
        list.resetTouchAndLatch();
    for (const auto& entry : sendAutomationStates)
        for (auto* list : { &entry.second->level, &entry.second->pan, &entry.second->mute, &entry.second->trim })
            list->resetTouchAndLatch();

    if (hasPublishedPluginAutomationRoutes.load(std::memory_order_acquire))
    {
        auto pluginSnapshot = std::atomic_load_explicit(
            &pluginAutomationSnapshot, std::memory_order_acquire);
        if (pluginSnapshot)
            for (const auto& route : *pluginSnapshot)
                if (route && route->automation)
                    route->automation->resetTouchAndLatch();
    }

    if (hasPublishedMIDICCAutomationRoutes.load(std::memory_order_acquire))
    {
        auto midiSnapshot = std::atomic_load_explicit(
            &midiCCAutomationSnapshot, std::memory_order_acquire);
        if (midiSnapshot)
            for (const auto& route : *midiSnapshot)
                if (route && route->automation)
                    route->automation->resetTouchAndLatch();
    }
}

void TrackProcessor::reclaimRetiredRealtimeGraphSnapshots()
{
    std::vector<std::shared_ptr<const RealtimeGraphSnapshot>>
        reclaim;
    {
        const juce::ScopedLock retirementGuard(
            realtimeGraphRetirementLock);
        if (realtimeGraphAudioReaders.load(
                std::memory_order_seq_cst) == 0)
        {
            reclaim.swap(
                retiredRealtimeGraphSnapshots);
        }
    }
}

void TrackProcessor::reclaimRetiredRealtimeAuxOwners()
{
    std::vector<std::shared_ptr<const void>> reclaim;
    {
        const juce::ScopedLock retirementGuard(
            realtimeAuxRetirementLock);
        if (realtimeAuxAudioReaders.load(
                std::memory_order_seq_cst) == 0)
        {
            reclaim.swap(
                retiredRealtimeAuxOwners);
        }
    }
}

void TrackProcessor::reclaimRetiredScheduledMIDISnapshots()
{
    std::vector<std::shared_ptr<const ScheduledMIDISnapshot>>
        reclaim;
    {
        const juce::ScopedLock retirementGuard(
            scheduledMIDIRetirementLock);
        if (scheduledMIDIAudioReaders.load(
                std::memory_order_seq_cst) == 0)
        {
            reclaim.swap(
                retiredScheduledMIDISnapshots);
        }
    }
}

void TrackProcessor::publishScheduledMIDIClips(
    std::shared_ptr<const ScheduledMIDISnapshot> snapshot)
{
    const juce::ScopedLock publicationGuard(
        scheduledMIDIPublicationLock);
    reclaimRetiredScheduledMIDISnapshots();
    const auto previous = std::atomic_load_explicit(
        &scheduledMIDIClips, std::memory_order_acquire);
    {
        const juce::ScopedLock retirementGuard(
            scheduledMIDIRetirementLock);
        if (previous != nullptr
            && previous.get() != snapshot.get())
        {
            retiredScheduledMIDISnapshots.push_back(
                previous);
        }
        std::atomic_store_explicit(
            &scheduledMIDIClips,
            snapshot,
            std::memory_order_release);
        const bool hasScheduledClips =
            snapshot != nullptr
            && ! snapshot->empty();
        scheduledMIDIClipsForAudio.store(
            hasScheduledClips
                ? snapshot.get()
                : nullptr,
            std::memory_order_seq_cst);
        hasScheduledMIDIClipsForAudio.store(
            hasScheduledClips,
            std::memory_order_release);
    }
}

void TrackProcessor::publishRealtimeStateSnapshots()
{
    // Serialise control-side publishers. The callback never acquires this lock.
    const juce::ScopedLock publicationGuard(
        realtimeGraphPublicationLock);
    for (auto& send : sends)
        prepareSendAutomation(send);
    // Reclaim only owners retired by an earlier publication. The owner replaced
    // below must survive at least one publication boundary so a reader that
    // starts concurrently can still observe it safely.
    reclaimRetiredRealtimeGraphSnapshots();
    const auto previous = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    auto next = std::make_shared<RealtimeGraphSnapshot>();
    next->generation =
        realtimeGraphGeneration.fetch_add(1, std::memory_order_relaxed) + 1;
    next->inputFX.assign(inputFXPlugins.begin(), inputFXPlugins.end());
    next->trackFX.assign(trackFXPlugins.begin(), trackFXPlugins.end());
    next->inputFXBypass = inputFXBypassedState;
    next->trackFXBypass = trackFXBypassedState;
    next->inputFXPrecisionOverrides = inputFXForceFloatOverrides;
    next->trackFXPrecisionOverrides = trackFXForceFloatOverrides;
    next->instrument = instrumentPlugin;
    const auto allNativeNAM = [] (const ProcessorSnapshot& processors)
    {
        return std::all_of(processors.begin(), processors.end(), [] (const ProcessorPtr& processor)
        {
            return dynamic_cast<OpenStudioNAMRack*>(processor.get()) != nullptr;
        });
    };
    // Classify on publication, never by names or a callback-time plugin scan.
    // Bypassed hosted slots also disqualify the graph: a bypass edit must not
    // introduce an unqualified processor into a worker's processing path.
    next->containsOnlyNativeNAM = next->instrument == nullptr
        && (!next->inputFX.empty() || !next->trackFX.empty())
        && allNativeNAM(next->inputFX) && allNativeNAM(next->trackFX);
    int outputChannels = 2;
    const auto includeOutputs = [&] (const auto& processors)
    {
        for (const auto& processor : processors)
            if (processor != nullptr)
                outputChannels = juce::jmax(outputChannels, processor->getTotalNumOutputChannels());
    };
    includeOutputs(next->inputFX);
    includeOutputs(next->trackFX);
    if (next->instrument != nullptr)
        outputChannels = juce::jmax(outputChannels, next->instrument->getTotalNumOutputChannels());
    processingChannelCount.store(juce::jlimit(2, maxProcessingChannels, outputChannels), std::memory_order_release);
    // Preserve quarantine by instance identity, including reorder/publication.
    const auto safetyFor = [&] (const ProcessorPtr& processor)
    {
        if (previous != nullptr)
        {
            if (processor == previous->instrument && previous->instrumentSafety)
                return previous->instrumentSafety;
            for (size_t index = 0; index < previous->inputFX.size(); ++index)
                if (processor == previous->inputFX[index]) return previous->inputSafety[index];
            for (size_t index = 0; index < previous->trackFX.size(); ++index)
                if (processor == previous->trackFX[index]) return previous->trackSafety[index];
        }
        auto safety = std::make_shared<ProcessorSafety>();
        if (auto* isolated = dynamic_cast<IsolatedPlugin*>(processor.get())) safety->remoteFailure = isolated->faultFlag();
        return safety;
    };
    for (const auto& processor : next->inputFX) next->inputSafety.push_back(safetyFor(processor));
    for (const auto& processor : next->trackFX) next->trackSafety.push_back(safetyFor(processor));
    next->instrumentSafety = safetyFor(next->instrument);
    next->sidechainSources = sidechainSources;
    next->sends = sends;

    const int preparedBlockSize = juce::jmax(
        1,
        fxBypassDryBuffer.getNumSamples() > 0
            ? fxBypassDryBuffer.getNumSamples()
            : kMinimumHostedPluginBlockSize);
    const auto prepareDelayStorage =
        [preparedBlockSize] (
            const ProcessorPtr& processor,
            const FXBypassDelayStoragePtr& reusable)
            -> FXBypassDelayStoragePtr
    {
        if (processor == nullptr)
            return {};

        const int reportedLatency =
            juce::jmax(0, processor->getLatencySamples());
        const int dryChannels = juce::jlimit(hostBypassDryChannels, maxProcessingChannels, processor->getMainBusNumOutputChannels());
        const int requiredCapacity =
            juce::jmax(
                kHostBypassLatencyHeadroomSamples,
                reportedLatency)
            + preparedBlockSize + 1;
        if (reusable != nullptr
            && reusable->processor == processor.get()
            && reusable->ring.getNumChannels()
                    >= dryChannels
            && reusable->ring.getNumSamples()
                    >= requiredCapacity)
        {
            reusable->publishedLatency.store(
                reportedLatency,
                std::memory_order_release);
            return reusable;
        }

        auto storage =
            std::make_shared<FXBypassDelayStorage>();
        storage->processor = processor.get();
        storage->publishedLatency.store(
            reportedLatency,
            std::memory_order_relaxed);
        storage->ring.setSize(
            dryChannels,
            requiredCapacity,
            false,
            true,
            false);
        storage->ring.clear();
        return storage;
    };

    for (size_t index = 0;
         index < maxRealtimeFXContinuitySlots;
         ++index)
    {
        const auto previousInput =
            previous != nullptr
                ? previous->inputFXBypassDelay[index]
                : FXBypassDelayStoragePtr {};
        const auto previousTrack =
            previous != nullptr
                ? previous->trackFXBypassDelay[index]
                : FXBypassDelayStoragePtr {};
        if (index < next->inputFX.size())
        {
            next->inputFXBypassDelay[index] =
                prepareDelayStorage(
                    next->inputFX[index],
                    previousInput);
        }
        if (index < next->trackFX.size())
        {
            next->trackFXBypassDelay[index] =
                prepareDelayStorage(
                    next->trackFX[index],
                    previousTrack);
        }
    }

    const auto published =
        std::static_pointer_cast<const RealtimeGraphSnapshot>(
            next);
    {
        const juce::ScopedLock retirementGuard(
            realtimeGraphRetirementLock);
        if (previous != nullptr
            && previous.get() != published.get())
        {
            retiredRealtimeGraphSnapshots.push_back(
                previous);
        }
        std::atomic_store_explicit(
            &realtimeGraphSnapshot,
            published,
            std::memory_order_release);
        realtimeGraphSnapshotForAudio.store(
            published.get(),
            std::memory_order_seq_cst);
        // Publish after the graph. A discovery racing a newer publication can
        // return an older candidate, which the worker's exact generation check
        // rejects before touching DSP. Empty/hosted graphs need no reader epoch.
        hasEmptyRealtimeGraphForAudio.store(
            published->inputFX.empty() && published->trackFX.empty() && published->instrument == nullptr
                && published->sends.empty() && published->sidechainSources.empty(),
            std::memory_order_release);
        parallelNAMChainLength.store(static_cast<int>(published->inputFX.size() + published->trackFX.size()),
                                     std::memory_order_relaxed);
        parallelNAMGraphCandidateGeneration.store(
            published->containsOnlyNativeNAM ? published->generation : 0,
            std::memory_order_release);
    }
}

void TrackProcessor::resetFXContinuityStates() noexcept
{
    inputFXContinuity.fill({});
    trackFXContinuity.fill({});
    instrumentContinuity = {};
}

void TrackProcessor::refreshHostBypassDelayStorage()
{
    const auto snapshot =
        std::atomic_load_explicit(
            &realtimeGraphSnapshot,
            std::memory_order_acquire);
    if (snapshot == nullptr)
        return;

    const int preparedBlockSize =
        juce::jmax(
            1,
            fxBypassDryBuffer.getNumSamples()
                    > 0
                ? fxBypassDryBuffer
                      .getNumSamples()
                : kMinimumHostedPluginBlockSize);
    const auto publishLatencyInPlace =
        [preparedBlockSize] (
            const ProcessorSnapshot& processors,
            const auto& storageArray)
    {
        if (processors.size()
            > storageArray.size())
            return false;

        for (size_t index = 0;
             index < processors.size();
             ++index)
        {
            const auto& processor =
                processors[index];
            const auto& storage =
                storageArray[index];
            if (processor == nullptr)
                continue;

            const int reportedLatency =
                juce::jmax(
                    0,
                    processor
                        ->getLatencySamples());
            const int requiredCapacity =
                juce::jmax(
                    kHostBypassLatencyHeadroomSamples,
                    reportedLatency)
                + preparedBlockSize + 1;
            if (storage == nullptr
                || storage->processor
                       != processor.get()
                || storage->ring
                       .getNumChannels()
                       < hostBypassDryChannels
                || storage->ring
                       .getNumSamples()
                       < requiredCapacity)
            {
                return false;
            }

            storage->publishedLatency.store(
                reportedLatency,
                std::memory_order_release);
        }
        return true;
    };

    // NAM sample-rate conversion changes the reported latency by only a few
    // dozen samples, well inside the existing 4096-sample headroom. Updating
    // these atomics avoids allocating and publishing a replacement graph
    // snapshot, whose final shared_ptr release could otherwise occur on a
    // 16-sample callback.
    if (publishLatencyInPlace(
            snapshot->inputFX,
            snapshot->inputFXBypassDelay)
        && publishLatencyInPlace(
            snapshot->trackFX,
            snapshot->trackFXBypassDelay))
    {
        return;
    }

    // Only genuinely larger plugin latency requires new delay storage.
    const juce::ScopedLock processorCallbackGuard(
        getCallbackLock());
    publishRealtimeStateSnapshots();
}

void TrackProcessor::applyPluginAutomationForProcessor(juce::AudioProcessor* proc,
                                                       bool isInputFX,
                                                       int fxIndex,
                                                       double blockTimeSeconds,
                                                       const PluginAutomationRouteSnapshot* routes, int numSamples)
{
    if (proc == nullptr
        || routes == nullptr
        || routes->empty())
        return;

    auto& params = proc->getParameters();

    for (const auto& route : *routes)
    {
        const bool processorMatches = route != nullptr
            && (route->targetProcessor != nullptr
                    ? route->targetProcessor == proc
                    : (route->isInputFX == isInputFX
                       && route->fxIndex == fxIndex));
        if (!route
            || ! processorMatches
            || route->automation == nullptr)
        {
            continue;
        }

        // Legacy projects may still contain automation lanes for retired NAM
        // controls. Ignore them permanently so old sessions cannot reactivate
        // or repeatedly publish unsupported topology/state choices.
        if (dynamic_cast<OpenStudioNAMRack*>(proc) != nullptr
            && (route->builtInParamId == "transposeSemitones"
                || route->builtInParamId == "inputMode"))
        {
            continue;
        }

        if (route->editorState) route->editorState->hostAutomating.store(false, std::memory_order_release);
        uint64_t generation = 0;
        if (getOpenStudioCLAPParameterReferenceGeneration(proc, route->paramIndex, generation)
            && generation != route->referenceGeneration)
        { route->automation->setMode(AutomationMode::Off); route->automation->clearPreview(); continue; }
        const auto mode = route->automation->getMode();
        if (route->automation->hasWrittenValue() && route->editorState && route->editorState->touching.load()
            && pluginAutomationClock && route->editorState->captureEpoch.load() == pluginAutomationClock->epoch.load())
            route->automation->setWrittenValue(route->editorState->value.load());
        const bool editorWriting = !forceAutomationReadDuringProcessing.load(std::memory_order_relaxed)
            && route->editorState && route->editorState->touching.load()
            && (mode == AutomationMode::Touch || mode == AutomationMode::Latch);
        if (!shouldApplyAutomation(*route->automation) || !route->automation->hasPlaybackData() || (editorWriting && !route->automation->hasPreview()))
        {
            // Off/Touch/Write preserve the actual knob. Never apply a stale
            // lane default, and force the next Read block to reclaim the knob.
            route->lastAppliedValue.store(std::numeric_limits<float>::quiet_NaN());
            continue;
        }
        if (route->builtInParamId.isEmpty() && juce::isPositiveAndBelow(route->paramIndex, params.size())
            && params[route->paramIndex]->isAutomatable()
            && deliverPluginAutomationPoints(params[route->paramIndex], *route->automation, blockTimeSeconds, getSampleRate(), numSamples, route->editorState))
        { route->lastAppliedValue.store(params[route->paramIndex]->getValue()); continue; }
        const float automatedValue = route->automation->eval(blockTimeSeconds);
        if (! std::isfinite(automatedValue))
            continue;

        const float clampedValue = juce::jlimit(0.0f, 1.0f, automatedValue);
        const float lastValue = route->lastAppliedValue.load(std::memory_order_relaxed);
        const bool hostValueChanged = route->builtInParamId.isEmpty()
            && juce::isPositiveAndBelow(route->paramIndex, params.size())
            && std::abs(params[route->paramIndex]->getValue() - clampedValue) > 1.0e-6f;
        if (std::isfinite(lastValue) && std::abs(lastValue - clampedValue) <= 1.0e-6f
            && !hostValueChanged
            && !(route->editorState && route->editorState->touching.load()))
            continue;

        if (route->builtInParamId.isNotEmpty())
        {
            OpenStudioBuiltInAutomationDescriptor descriptor;
            descriptor.minimum = route->builtInMinimum;
            descriptor.maximum = route->builtInMaximum;
            descriptor.discrete = route->builtInDiscrete;
            descriptor.curve = route->builtInCurve;
            auto rawValue = openStudioBuiltInNormalizedToValue(
                descriptor, clampedValue);
            if (route->builtInDiscrete)
                rawValue = std::round(rawValue);
            if (! setOpenStudioBuiltInParameterValue(proc, route->builtInParamId, rawValue))
                continue;
        }
        else
        {
            if (route->paramIndex < 0 || route->paramIndex >= params.size())
                continue;
            auto* param = params[route->paramIndex];
            if (param == nullptr || !param->isAutomatable())
                continue;
            param->setValue(clampedValue);
        }
        route->lastAppliedValue.store(clampedValue, std::memory_order_relaxed);
    }
}

const juce::String TrackProcessor::getName() const
{
    return "Track Processor";
}

bool TrackProcessor::acceptsMidi() const
{
    auto currentTrackType = trackType.load(std::memory_order_acquire);
    return currentTrackType == TrackType::MIDI || currentTrackType == TrackType::Instrument;
}

bool TrackProcessor::producesMidi() const
{
    auto currentTrackType = trackType.load(std::memory_order_acquire);
    return currentTrackType == TrackType::MIDI || currentTrackType == TrackType::Instrument;
}

bool TrackProcessor::isMidiEffect() const
{
    return false;
}

double TrackProcessor::getTailLengthSeconds() const
{
    double serialTailSeconds = 0.0;
    const auto addProcessorTail = [&serialTailSeconds] (const juce::AudioProcessor* processor)
    {
        if (processor == nullptr)
            return;

        const double processorTail = processor->getTailLengthSeconds();
        if (!std::isnan(processorTail) && processorTail > 0.0)
            serialTailSeconds += processorTail;
    };

    for (int index = 0; index < static_cast<int>(inputFXPlugins.size()); ++index)
    {
        const auto& plugin = inputFXPlugins[static_cast<size_t>(index)];
        if (plugin && ! getInputFXBypassed(index))
            addProcessorTail(plugin.get());
    }

    addProcessorTail(instrumentPlugin.get());

    for (int index = 0; index < static_cast<int>(trackFXPlugins.size()); ++index)
    {
        const auto& plugin = trackFXPlugins[static_cast<size_t>(index)];
        if (plugin && ! getTrackFXBypassed(index))
            addProcessorTail(plugin.get());
    }

    return serialTailSeconds;
}

double TrackProcessor::getOfflineRenderTailLengthSeconds() const
{
    if (isFreezePlayback()) return 0.0;

    double serialTailSeconds = 0.0;
    const auto automationSnapshot = std::atomic_load_explicit(
        &pluginAutomationSnapshot, std::memory_order_acquire);
    const auto getNAMTailAutomationModule = [] (const juce::String& parameterId)
    {
        if (parameterId == "delayEnabled" || parameterId == "delayMix"
            || parameterId == "delayTimeMs" || parameterId == "delayFeedback"
            || parameterId == "delayMod" || parameterId == "delayMode"
            || parameterId == "delayPingPong" || parameterId == "delayTempoSync")
            return static_cast<std::uint32_t>(OpenStudioNAMRack::tailAutomationDelay);
        if (parameterId == "reverbEnabled" || parameterId == "reverbMix"
            || parameterId == "reverbDecaySec" || parameterId == "reverbPreDelayMs"
            || parameterId == "reverbTone" || parameterId == "reverbLowCutHz"
            || parameterId == "reverbShimmer" || parameterId == "reverbVoice"
            || parameterId == "reverbPad")
            return static_cast<std::uint32_t>(OpenStudioNAMRack::tailAutomationReverb);
        if (parameterId == "modulatorEnabled" || parameterId == "chorusMix"
            || parameterId == "modulatorMode" || parameterId == "modulatorFeedback")
            return static_cast<std::uint32_t>(OpenStudioNAMRack::tailAutomationModulator);
        if (parameterId == "cabEnabled"
            || parameterId == "cabRoomEnabled"
            || parameterId == "cabRoomAmount"
            || parameterId == "cabRoomWidth"
            || parameterId == "cabDoublerEnabled"
            || parameterId == "cabDoublerMix"
            || parameterId == "cabDoublerDelayMs"
            || parameterId == "cabDoublerSpread")
            return static_cast<std::uint32_t>(OpenStudioNAMRack::tailAutomationCab);
        return static_cast<std::uint32_t>(OpenStudioNAMRack::tailAutomationNone);
    };
    const auto getTailAutomationMask = [&] (bool isInputFX, int fxIndex)
    {
        std::uint32_t mask = OpenStudioNAMRack::tailAutomationNone;
        if (! automationSnapshot)
            return mask;
        for (const auto& route : *automationSnapshot)
        {
            if (route && route->isInputFX == isInputFX && route->fxIndex == fxIndex
                && route->automation
                && route->automation->shouldPlaybackForRead())
            {
                const auto module =
                    getNAMTailAutomationModule(route->builtInParamId);
                const bool hasRelevantPoints =
                    route->automation->hasPlaybackData();
                if (hasRelevantPoints)
                {
                    mask |= module;
                }
            }
        }
        return mask;
    };
    const auto instrumentTailForRoute = [&automationSnapshot] (const juce::AudioProcessor* processor, bool isInputFX, int fxIndex)
    {
        const auto* synth = dynamic_cast<const OpenStudioBasicSynthInstrument*>(processor);
        const auto* piano = dynamic_cast<const OpenStudioPianoInstrument*>(processor);
        const auto* guitar = dynamic_cast<const OpenStudioCleanGuitarInstrument*>(processor);
        const auto* drums = dynamic_cast<const OpenStudioDrumInstrument*>(processor);
        double tail = processor->getTailLengthSeconds();
        if ((!synth && !piano && !guitar && !drums) || !automationSnapshot) return tail;
        for (const auto& route : *automationSnapshot)
        {
            if (!route || route->fxIndex != fxIndex || route->isInputFX != isInputFX
                || route->targetProcessor != processor || !route->automation
                || !route->automation->shouldPlaybackForRead() || !route->automation->hasPlaybackData()) continue;
            const auto& id = route->builtInParamId;
            // Generic parameter routes do not carry a stable built-in ID;
            // conservatively reserve the maximum for those instrument routes.
            const bool relevant = id.isEmpty() || id == "releaseMs"
                || (synth && id.startsWith("matrix"))
                || (drums && (id.startsWith("pieceDecay") || id == "articulationEngine"))
                || ((piano || guitar) && (id == "coupledBody" || id == "bodyDecay"));
            if (relevant) return synth ? synth->getMaximumTailLengthSeconds()
                : piano ? piano->getMaximumTailLengthSeconds() : guitar ? guitar->getMaximumTailLengthSeconds() : drums->getMaximumTailLengthSeconds();
        }
        return tail;
    };
    const auto addProcessorTail = [&serialTailSeconds, &getTailAutomationMask, &instrumentTailForRoute]
        (const juce::AudioProcessor* processor, bool isInputFX, int fxIndex)
    {
        if (processor == nullptr) return;
        double processorTail = instrumentTailForRoute(processor, isInputFX, fxIndex);
        if (const auto* rack = dynamic_cast<const OpenStudioNAMRack*>(processor))
            processorTail = rack->getAutomatedTailLengthSeconds(getTailAutomationMask(isInputFX, fxIndex));
        if (!std::isnan(processorTail) && processorTail > 0.0) serialTailSeconds += processorTail;
    };

    for (int index = 0; index < static_cast<int>(inputFXPlugins.size()); ++index)
    {
        const auto& plugin = inputFXPlugins[static_cast<size_t>(index)];
        if (plugin && ! getInputFXBypassed(index))
            addProcessorTail(plugin.get(), true, index);
    }
    // Instruments do not use track/input FX automation route identities.
    if (instrumentPlugin)
    {
        const double instrumentTail = instrumentTailForRoute(instrumentPlugin.get(), false, -1);
        if (!std::isnan(instrumentTail) && instrumentTail > 0.0)
            serialTailSeconds += instrumentTail;
    }
    for (int index = 0; index < static_cast<int>(trackFXPlugins.size()); ++index)
    {
        const auto& plugin = trackFXPlugins[static_cast<size_t>(index)];
        if (plugin && ! getTrackFXBypassed(index))
            addProcessorTail(plugin.get(), false, index);
    }
    return serialTailSeconds;
}

int TrackProcessor::getNumPrograms()
{
    return 1;
}

int TrackProcessor::getCurrentProgram()
{
    return 0;
}

void TrackProcessor::setCurrentProgram (int index)
{
    juce::ignoreUnused (index);
}

const juce::String TrackProcessor::getProgramName (int index)
{
    juce::ignoreUnused (index);
    return {};
}

void TrackProcessor::recomputePanGains()
{
    const float currentVolumeDb = trackVolumeDB.load(std::memory_order_relaxed);
    const float currentPan = trackPan.load(std::memory_order_relaxed);
    const float volumeGain = MixerGain::fromDecibels(currentVolumeDb);
    float lGain = 1.0f;
    float rGain = 1.0f;
    computePanLawGains(
        panLaw.load(std::memory_order_acquire),
        currentPan,
        volumeGain,
        lGain,
        rGain);

    cachedPanL.store(lGain, std::memory_order_relaxed);
    cachedPanR.store(rGain, std::memory_order_relaxed);
}

void TrackProcessor::setVolume(float newVolume)
{
    if (volumeAutomation.hasWrittenValue()) volumeAutomation.setWrittenValue(juce::jlimit(-60.0f, 12.0f, newVolume));
    trackVolumeDB.store(juce::jlimit(-60.0f, 12.0f, newVolume), std::memory_order_relaxed);
    recomputePanGains();
}

void TrackProcessor::setPan(float newPan)
{
    if (panAutomation.hasWrittenValue()) panAutomation.setWrittenValue(juce::jlimit(-1.0f, 1.0f, newPan));
    trackPan.store(juce::jlimit(-1.0f, 1.0f, newPan), std::memory_order_relaxed);
    recomputePanGains();
}

void TrackProcessor::setMute(bool shouldMute)
{
    if (muteAutomation.hasWrittenValue()) muteAutomation.setWrittenValue(shouldMute ? 1.0f : 0.0f);
    if (isMuted.exchange(shouldMute) != shouldMute) queueAllNotesOff();
}

void TrackProcessor::setStereoWidth(float widthPercent)
{
    stereoWidth.store(juce::jlimit(0.0f,200.0f,widthPercent));
    if(widthAutomation.hasWrittenValue())widthAutomation.setWrittenValue(widthPercentToBackend(getStereoWidth()));
}

void TrackProcessor::setSolo(bool shouldSolo)
{
    isSoloed.store(shouldSolo);
}

void TrackProcessor::changeProgramName (int index, const juce::String& newName)
{
    juce::ignoreUnused (index, newName);
}

// Helper: call prepareToPlay on a plugin while preserving its bus layout.
//
// Some plugins (e.g. Amplitube 5) change their bus configuration in response to
// prepareToPlay — for example switching from mono-in/stereo-out (correct for a
// guitar amp) to stereo-in/stereo-out (incorrect: processes L and R independently
// through different cab tuning, producing a "polyphonic/doubled" artefact when
// the same mono signal is duplicated to both channels).
//
// The old code accidentally avoided this because TrackProcessor::prepareToPlay was
// empty, so getSampleRate()/getBlockSize() returned 0/0 and plugins ignored the call.
// Now that we call prepareToPlay with valid values, we must restore the layout.
static void preparePluginPreservingLayout(juce::AudioProcessor* plugin, double sampleRate,
                                          int maxBlock, ProcessingPrecisionMode precisionMode,
                                          int routedInputChannels = 2)
{
    const juce::ScopedLock pluginCallbackGuard(plugin->getCallbackLock());
    const int safeMaxBlock = getSafeHostedPluginBlockSize(maxBlock, plugin);

    // NAM graph topology depends on the host route width. Publish it before
    // prepare/reset so a newly inserted mono guitar Rack cannot begin in its
    // default stereo topology and perform an avoidable first-callback handoff.
    if (auto* const rack = dynamic_cast<OpenStudioNAMRack*>(plugin))
        rack->setRoutedInputChannelCount(routedInputChannels);

    if (plugin->supportsDoublePrecisionProcessing())
    {
        plugin->setProcessingPrecision(
            precisionMode == ProcessingPrecisionMode::Hybrid64
                ? juce::AudioProcessor::doublePrecision
                : juce::AudioProcessor::singlePrecision);
    }

    auto savedLayout = plugin->getBusesLayout();
    plugin->prepareToPlay(sampleRate, safeMaxBlock);

    // If prepareToPlay changed the bus layout, restore and re-prepare so the
    // plugin operates with its original (createPluginInstance) channel config.
    if (plugin->getBusesLayout() != savedLayout)
    {
        if (plugin->setBusesLayout(savedLayout))
        {
            plugin->prepareToPlay(sampleRate, safeMaxBlock);
        }
        else
        {
            juce::Logger::writeToLog("TrackProcessor: Plugin refused saved bus layout during prepare: "
                                     + plugin->getName()
                                     + " requestedBlock=" + juce::String(maxBlock)
                                     + " safeBlock=" + juce::String(safeMaxBlock));
        }
    }
}

static ProcessingPrecisionMode resolvePluginPrecisionMode(ProcessingPrecisionMode engineMode, bool forceFloat)
{
    return forceFloat ? ProcessingPrecisionMode::Float32 : engineMode;
}

void TrackProcessor::prepareToPlay (double sampleRate, int samplesPerBlock)
{
    if (auto* owner = launcherMIDIMergerForAudio.load(std::memory_order_acquire)) owner->reset();
    launcherMIDIHasOwnership.store(false, std::memory_order_release);
    preparedRealtimeBlockCapacity = 0;
    if (!std::isfinite(sampleRate) || sampleRate <= 0.0
        || samplesPerBlock <= 0 || samplesPerBlock > 65536)
        return;
    // Tracks are also prepared directly before a running graph adds its node.
    // Keep AudioProcessor's metadata in sync: the fallback sampler and automation
    // read getSampleRate(), which otherwise remains zero until graph preparation.
    assistedStrip.reset();
    assistedNextTime = -1.;
    setRateAndBufferSizeDetails(sampleRate, samplesPerBlock);
    realtimeFXTailSampleRateHz.store(
        juce::roundToInt(juce::jlimit(8000.0, 384000.0,
                                     sampleRate > 0.0 ? sampleRate : 44100.0)),
        std::memory_order_release);
    // Pre-allocate FX processing buffer with enough channels for complex plugins.
    // Use the actual device block size here — the buffer just needs to hold one callback.
    fxProcessBuffer.setSize(kMaxFXChannels, samplesPerBlock);
    fxProcessBufferDouble.setSize(kMaxFXChannels, samplesPerBlock);
    fxBypassDryBuffer.setSize(kMaxFXChannels, samplesPerBlock);
    constexpr double hostBypassRampSeconds = 0.020;
    fxBypassRampStep = 1.0f
        / static_cast<float>(juce::jmax(
            1,
            juce::roundToInt(
                juce::jmax(1.0, sampleRate)
                * hostBypassRampSeconds)));
    constexpr double continuityRampSeconds = 0.008;
    fxContinuityRampSamples = juce::jmax(
        1,
        juce::roundToInt(
            juce::jmax(1.0, sampleRate)
            * continuityRampSeconds));

    // Prepare PDC delay line
    {
        juce::dsp::ProcessSpec spec;
        spec.sampleRate = sampleRate;
        spec.maximumBlockSize = static_cast<juce::uint32>(samplesPerBlock);
        spec.numChannels = 2;
        pdcDelayLine.prepare(spec);
        pdcCurrentDelaySamples =
            juce::jmax(
                0,
                pdcDelaySamples.load(
                    std::memory_order_relaxed));
        pdcTargetDelaySamples =
            pdcCurrentDelaySamples;
        pdcPendingDelaySamples =
            pdcCurrentDelaySamples;
        pdcTransitionSamplesRemaining = 0;
        pdcTransitionSamplesTotal =
            juce::jmax(
                1,
                juce::roundToInt(
                    juce::jmax(1.0, sampleRate)
                    * 0.020));
        pdcDelayLine.setDelay(
            static_cast<float>(
                pdcCurrentDelaySamples));
    }

    // Preserve the actual device size until the per-processor policy is applied.
    const int pluginMaxBlock = samplesPerBlock;

    // Propagate new sample rate and buffer size to all internal FX plugins,
    // preserving each plugin's bus layout (see preparePluginPreservingLayout).
    for (int index = 0; index < static_cast<int>(inputFXPlugins.size()); ++index)
    {
        auto& plugin = inputFXPlugins[static_cast<size_t>(index)];
        if (plugin)
        {
            preparePluginPreservingLayout(plugin.get(), sampleRate, pluginMaxBlock,
                                          resolvePluginPrecisionMode(processingPrecisionMode,
                                                                     getInputFXPrecisionOverride(index)),
                                          inputChannelCount.load(std::memory_order_acquire));
            plugin->reset();
        }
    }

    for (int index = 0; index < static_cast<int>(trackFXPlugins.size()); ++index)
    {
        auto& plugin = trackFXPlugins[static_cast<size_t>(index)];
        if (plugin)
        {
            juce::ignoreUnused (araController, araFXIndex);
            const int pluginBlockSize = pluginMaxBlock;
            preparePluginPreservingLayout(plugin.get(), sampleRate, pluginBlockSize,
                                          resolvePluginPrecisionMode(processingPrecisionMode,
                                                                     getTrackFXPrecisionOverride(index)),
                                          inputChannelCount.load(std::memory_order_acquire));
            plugin->reset();
        }
    }

    // Also re-prepare instrument plugin if loaded
    if (instrumentPlugin)
    {
        preparePluginPreservingLayout(instrumentPlugin.get(), sampleRate, pluginMaxBlock,
                                      resolvePluginPrecisionMode(processingPrecisionMode,
                                                                 instrumentForceFloatOverride.load(std::memory_order_acquire)));
        instrumentPlugin->reset();
    }

    // Prepare channel strip EQ
    channelStripEQ.setPowerEnabled(
        channelStripEQEnabled.load(std::memory_order_acquire));
    channelStripEQ.prepareToPlay(sampleRate, samplesPerBlock);

    // Pre-allocate pre-fader buffer for send routing (2-channel stereo)
    preFaderBuffer.setSize(maxProcessingChannels, samplesPerBlock);
    // The tap is populated only when a send needs it. Keep fresh/reprepared
    // tracks deterministic before that first capture, including unused channels.
    preFaderBuffer.clear();
    automationGainBuffer.setSize(8, samplesPerBlock);
    realtimeFallbackBuffer.setSize(2, samplesPerBlock);
    publishRealtimeStateSnapshots();
    resetFXContinuityStates();
    const auto preparedGraph = std::atomic_load(&realtimeGraphSnapshot);
    for (const auto& safety : preparedGraph->inputSafety) safety->reset();
    for (const auto& safety : preparedGraph->trackSafety) safety->reset();
    preparedGraph->instrumentSafety->reset();
    invalidatePluginAutomationCache();
    refreshRealtimeFXTailBudgetOnControlThread();
    realtimeFXTailActive.store(false, std::memory_order_release);
    realtimeFXTailResetPending.store(false, std::memory_order_release);
    realtimeFXTailHardSamplesRemaining = 0;
    realtimeFXTailMinimumSamplesRemaining = 0;
    realtimeFXTailQuietSamples = 0;
    realtimeFXTailLastPublishedBudgetSamples = 0;
    realtimeFXPreviousBlockHadInput = false;
    preparedRealtimeBlockCapacity = samplesPerBlock;
}

void TrackProcessor::releaseResources()
{
    preparedRealtimeBlockCapacity = 0;
}

void TrackProcessor::refreshRealtimeFXTailBudgetOnControlThread()
{
    double reportedTailSeconds = 0.0;
    try
    {
        reportedTailSeconds = getTailLengthSeconds();
    }
    catch (...)
    {
        // A hosted plugin must not be able to disable bounded tail servicing.
        // The conservative fallback below is long enough for the built-in rack.
        reportedTailSeconds = 30.0;
    }

    if (! std::isfinite(reportedTailSeconds) || reportedTailSeconds < 0.0)
        reportedTailSeconds = 30.0;

    const double safeSampleRate = static_cast<double>(
        realtimeFXTailSampleRateHz.load(std::memory_order_acquire));
    // Keep the service finite without imposing an arbitrary musical limit.
    // The callback countdown is an int, so its representable duration at the
    // current sample rate is the only hard cap.  This covers the NAM Rack's
    // sparse 10-BPM synced repeats (and long standalone built-in delays) while
    // still protecting the realtime path from a malformed hosted tail report.
    const double maximumCountdownSeconds =
        static_cast<double>(std::numeric_limits<int>::max() - 1)
        / juce::jmax(1.0, safeSampleRate);
    const double boundedTailSeconds = juce::jlimit(
        0.0,
        juce::jmax(0.0,
                   maximumCountdownSeconds - kRealtimeFXTailSafetySeconds),
        reportedTailSeconds);
    const double budgetSeconds = juce::jlimit(
        kRealtimeFXTailQuietWindowSeconds,
        maximumCountdownSeconds,
        boundedTailSeconds + kRealtimeFXTailSafetySeconds);
    // A quiet window is not proof that a sparse delay has ended.  Do not allow
    // the quiet detector to finish servicing until the processor's complete
    // declared tail horizon has elapsed.
    const double minimumDrainSeconds = boundedTailSeconds;

    realtimeFXTailBudgetSamples.store(
        juce::jmax(1, juce::roundToInt(budgetSeconds * safeSampleRate)),
        std::memory_order_release);
    realtimeFXTailMinimumDrainSamples.store(
        juce::jmax(0, juce::roundToInt(minimumDrainSeconds * safeSampleRate)),
        std::memory_order_release);
}

void TrackProcessor::resetExpiredRealtimeFXTailOnControlThread()
{
    if (! realtimeFXTailResetPending.load(std::memory_order_acquire))
        return;

    const auto requestedGeneration =
        realtimeFXTailResetGeneration.load(std::memory_order_acquire);
    if (realtimeFXTailActivityGeneration.load(std::memory_order_acquire)
        != requestedGeneration)
    {
        realtimeFXTailResetPending.store(false, std::memory_order_release);
        return;
    }

    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    const auto resetProcessor = [&] (const ProcessorPtr& processor)
    {
        if (processor == nullptr
            || realtimeFXTailActivityGeneration.load(std::memory_order_acquire)
                != requestedGeneration)
        {
            return;
        }

        // Arbitrary hosted reset() implementations stay off the callback. Each
        // FX callback uses ScopedTryLock, so it falls back to latency-aligned
        // dry audio instead of ever waiting for this control-thread reset.
        const juce::ScopedLock processorGuard(processor->getCallbackLock());
        if (realtimeFXTailActivityGeneration.load(std::memory_order_acquire)
            == requestedGeneration)
        {
            processor->reset();
        }
    };

    if (graph != nullptr)
    {
        for (const auto& processor : graph->inputFX)
            resetProcessor(processor);
        resetProcessor(graph->instrument);
        for (const auto& processor : graph->trackFX)
            resetProcessor(processor);
    }

    if (realtimeFXTailActivityGeneration.load(std::memory_order_acquire)
        == requestedGeneration)
    {
        realtimeFXTailActive.store(false, std::memory_order_release);
        realtimeFXTailResetPending.store(false, std::memory_order_release);
    }
}

void TrackProcessor::timerCallback()
{
    const auto graph = std::atomic_load(&realtimeGraphSnapshot);
    const auto report = [this] (const std::shared_ptr<ProcessorSafety>& safety,
                            const char* chain, int index)
    {
        if (safety && safety->reportPending.exchange(false, std::memory_order_acq_rel))
            OpenStudioCrashDiagnostics::recordBreadcrumb("processor_fault",
                "trackId=" + diagnosticsTrackId + " chain=" + chain + " slot=" + juce::String(index)
                + " reason=" + juce::String(static_cast<int>(safety->lastFailure.load()))
                + " fault latched; explicit bypass/re-enable or reload resets it");
    };
    if (graph)
    {
        for (size_t index = 0; index < graph->inputSafety.size(); ++index)
            report(graph->inputSafety[index], "input", static_cast<int>(index));
        for (size_t index = 0; index < graph->trackSafety.size(); ++index)
            report(graph->trackSafety[index], "track", static_cast<int>(index));
        report(graph->instrumentSafety, "instrument", -1);
    }
    if (realtimeFXTailActive.load(std::memory_order_acquire)
        && ! realtimeFXTailResetPending.load(std::memory_order_acquire))
    {
        // Tail controls (especially NAM Rack decay/delay) can change without a
        // graph publication. Query them on the control thread, never in the
        // 8/16-sample callback.
        refreshRealtimeFXTailBudgetOnControlThread();
    }

    resetExpiredRealtimeFXTailOnControlThread();
}

int TrackProcessor::getProcessorFault(bool input, int index) const
{
    const auto graph = std::atomic_load(&realtimeGraphSnapshot);
    if (!graph) return 0;
    const auto& states = input ? graph->inputSafety : graph->trackSafety;
    if (index < 0 || static_cast<size_t>(index) >= states.size()) return 0;
    return static_cast<int>(states[static_cast<size_t>(index)]->failure.load(std::memory_order_acquire));
}

bool TrackProcessor::hasLatchedProcessorFault() const
{
    const auto graph = std::atomic_load(&realtimeGraphSnapshot);
    if (!graph) return false;
    const auto failed = [](const auto& state) {
        return state && state->failure.load(std::memory_order_acquire) != ProcessorSafety::Failure::none;
    };
    return failed(graph->instrumentSafety)
        || std::any_of(graph->inputSafety.begin(), graph->inputSafety.end(), failed)
        || std::any_of(graph->trackSafety.begin(), graph->trackSafety.end(), failed);
}

bool TrackProcessor::isBusesLayoutSupported (const BusesLayout& layouts) const
{
    juce::ignoreUnused (layouts);
    return true; // Simplified
}

void TrackProcessor::processBlock (juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midiMessages)
{
    (void) tryProcessBlock(buffer, midiMessages);
}

bool TrackProcessor::tryProcessBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midiMessages,
                                     OfflineBalance* balance)
{
    return tryProcessTrackBlock(buffer, midiMessages, false, balance);
}

bool TrackProcessor::processFreezeCaptureBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midiMessages)
{
    return tryProcessTrackBlock(buffer, midiMessages, true);
}

bool TrackProcessor::tryProcessTrackBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midiMessages,
                                          bool freezeCapture, OfflineBalance* balance)
{
    // Main-pair PDC and multichannel processor storage are prepared off-thread.
    // Reject before any DSP, pointer access or send tap can observe a malformed
    // block. Re-preparation belongs to the device/control path, never here.
    if (preparedRealtimeBlockCapacity <= 0
        || buffer.getNumSamples() > preparedRealtimeBlockCapacity
        || buffer.getNumChannels() < 1 || buffer.getNumChannels() > getProcessingChannelCount())
    {
        buffer.clear();
        preFaderBuffer.clear();
        midiMessages.clear();
        resetRMS();
        OpenStudioCrashDiagnostics::recordRealtimeFault(
            OpenStudioCrashDiagnostics::RealtimeFault::trackBufferContract);
        return false;
    }
    if (buffer.getNumSamples() == 0)
        return true;
    if (!ProcessorSafety::isFinite(buffer))
    {
        buffer.clear();
        preFaderBuffer.clear();
        resetRMS();
        OpenStudioCrashDiagnostics::recordRealtimeFault(
            OpenStudioCrashDiagnostics::RealtimeFault::trackBufferContract);
        return false;
    }
    if (freezeCapture)
        processBlockInternal(buffer, midiMessages, nullptr, true);
    else if (isFreezePlayback())
    {
        juce::ScopedNoDenormals noDenormals;
        midiMessages.clear();
        const bool muteAutomationCanUnmute = muteAutomation.hasPlaybackData() && shouldApplyAutomation(muteAutomation);
        if (isMuted.load() && !ignoreStaticMuteDuringProcessing.load(std::memory_order_relaxed) && !muteAutomationCanUnmute)
        {
            buffer.clear();
            preFaderBuffer.clear();
            currentRMS = 0.0f;
        }
        else
        {
            const ScopedTrackRealtimeReader graphReadGuard(realtimeGraphAudioReaders);
            const auto* graph = realtimeGraphSnapshotForAudio.load(std::memory_order_seq_cst);
            processTrackPDC(buffer);
            (void) processTrackOutput(buffer, graph != nullptr && !graph->sends.empty(),
                blockStartTimeSeconds, juce::jmax(1.0, getSampleRate()), panLaw.load(std::memory_order_acquire), balance);
        }
    }
    else if (balance || !tryProcessTinyEmptyGraph(buffer, midiMessages))
        processBlockInternal(buffer, midiMessages, nullptr, false, balance);
    return true;
}

bool TrackProcessor::isParallelNAMGraphEligible(const RealtimeGraphSnapshot* graph) const noexcept
{
    return graph != nullptr && graph->generation != 0 && graph->containsOnlyNativeNAM
        && !isFreezePlayback()
        && trackType.load(std::memory_order_acquire) == TrackType::Audio
        && araFXIndexForRealtime.load(std::memory_order_acquire) < 0;
}

uint64 TrackProcessor::getParallelNAMGraphGeneration() const noexcept
{
    const auto candidate = parallelNAMGraphCandidateGeneration.load(std::memory_order_acquire);
    return candidate != 0
        && !isFreezePlayback()
        && trackType.load(std::memory_order_acquire) == TrackType::Audio
        && araFXIndexForRealtime.load(std::memory_order_acquire) < 0
            ? candidate : 0;
}

bool TrackProcessor::tryProcessBlockParallel(juce::AudioBuffer<float>& buffer,
                                            juce::MidiBuffer& midiMessages,
                                            uint64 expectedGeneration)
{
    if (expectedGeneration == 0)
        return false;

    // Control-side chain and precision edits already use this lock. A worker
    // may reject the block but must never wait for them. Device/offline
    // preparation and destruction additionally require the host's worker drain.
    const juce::ScopedTryLock processingGuard(getCallbackLock());
    if (!processingGuard.isLocked())
        return false;
    const ScopedTrackRealtimeReader graphReadGuard(realtimeGraphAudioReaders);
    const auto* const graph = realtimeGraphSnapshotForAudio.load(std::memory_order_seq_cst);
    if (!isParallelNAMGraphEligible(graph) || graph->generation != expectedGeneration)
        return false;
    if (preparedRealtimeBlockCapacity <= 0
        || buffer.getNumSamples() > preparedRealtimeBlockCapacity
        || buffer.getNumChannels() < 1 || buffer.getNumChannels() > getProcessingChannelCount()
        || !ProcessorSafety::isFinite(buffer))
        return false;
    if (buffer.getNumSamples() == 0)
        return true;

    processBlockInternal(buffer, midiMessages, graph);
    return true;
}

juce::var TrackProcessor::runParallelNAMEligibilityRegression()
{
    const auto bypassHistoryRegression = []
    {
        bool exact = true;
        int blocks = 0;
        for (const int ringSize : { 1, 7, 64, 4096 })
        for (const int channels : { 1, 2, 6 })
        {
            juce::AudioBuffer<float> expected(channels + 1, ringSize), actual(channels + 1, ringSize);
            for (int channel = 0; channel <= channels; ++channel)
                for (int frame = 0; frame < ringSize; ++frame)
                    expected.setSample(channel, frame, static_cast<float>(channel * 10000 + frame));
            actual.makeCopyOf(expected);
            int referencePosition = ringSize - 1, actualPosition = referencePosition;
            for (const int count : { 0, 1, 8, 16, 63, 128, 8193, 16 })
            {
                juce::AudioBuffer<float> input(channels, count);
                for (int channel = 0; channel < channels; ++channel)
                    for (int frame = 0; frame < count; ++frame)
                        input.setSample(channel, frame, static_cast<float>(blocks * 1000 + channel * 100 + frame) * 0.001f);
                // Frozen sample-wise history update, independent of span sizes.
                for (int frame = 0; frame < count; ++frame)
                {
                    for (int channel = 0; channel < channels; ++channel)
                        expected.setSample(channel, referencePosition, input.getSample(channel, frame));
                    if (++referencePosition == ringSize) referencePosition = 0;
                }
                actualPosition = copyBypassHistory(actual, input, channels, actualPosition);
                exact = exact && referencePosition == actualPosition;
                for (int channel = 0; channel <= channels; ++channel)
                    exact = exact && std::memcmp(expected.getReadPointer(channel), actual.getReadPointer(channel),
                        static_cast<size_t>(ringSize) * sizeof(float)) == 0;
                ++blocks;
            }
        }
        auto* evidence = new juce::DynamicObject();
        evidence->setProperty("pass", exact);
        evidence->setProperty("blocks", blocks);
        evidence->setProperty("scope", "Exact ring contents and cursor versus sample-wise history, including empty/tiny/oversize blocks, repeated wraps, 1/2/6 channels and untouched auxiliary storage. Audible latency/bypass transitions retain their existing path.");
        return juce::var(evidence);
    }();
    constexpr double sampleRate = 48000.0;
    constexpr int capacity = 16;
    auto serial = std::make_unique<TrackProcessor>();
    auto parallel = std::make_unique<TrackProcessor>();
    const bool emptyRejected = parallel->getParallelNAMGraphGeneration() == 0;
    const auto probeRegression = []
    {
        // Model the eligibility-discovery work of 31 tracks at 48 kHz / 8
        // samples. This has no device or DSP timing claim: actual callback
        // deadlines remain a separate hardware qualification.
        constexpr int trackCount = 31;
        constexpr int callbackBatches = 6000;
        std::vector<std::unique_ptr<TrackProcessor>> probes;
        probes.reserve(trackCount);
        for (int track = 0; track < trackCount; ++track) probes.push_back(std::make_unique<TrackProcessor>());
        std::vector<double> guardedTimes, cachedTimes;
        guardedTimes.reserve(callbackBatches); cachedTimes.reserve(callbackBatches);
        juce::uint64 guardedSum = 0, cachedSum = 0;
        juce::int64 guardedEpochEntries = 0, cachedQueries = 0;
        const auto toMicroseconds = 1000000.0 / static_cast<double>(juce::Time::getHighResolutionTicksPerSecond());
        for (int batch = 0; batch < callbackBatches; ++batch)
        {
            const auto guarded = [&]
            {
                const auto start = juce::Time::getHighResolutionTicks();
                for (const auto& probe : probes)
                {
                    // Previous discovery path, retained only as a fixture
                    // reference. The worker still uses this ownership guard.
                    const ScopedTrackRealtimeReader guard(probe->realtimeGraphAudioReaders);
                    const auto* graph = probe->realtimeGraphSnapshotForAudio.load(std::memory_order_seq_cst);
                    guardedSum += probe->isParallelNAMGraphEligible(graph) ? graph->generation : 0;
                    ++guardedEpochEntries;
                }
                guardedTimes.push_back(static_cast<double>(juce::Time::getHighResolutionTicks() - start) * toMicroseconds);
            };
            const auto cached = [&]
            {
                const auto start = juce::Time::getHighResolutionTicks();
                for (const auto& probe : probes)
                {
                    cachedSum += probe->getParallelNAMGraphGeneration();
                    ++cachedQueries;
                }
                cachedTimes.push_back(static_cast<double>(juce::Time::getHighResolutionTicks() - start) * toMicroseconds);
            };
            if ((batch & 1) == 0) { guarded(); cached(); }
            else { cached(); guarded(); }
        }
        bool readersRetired = true, cachesEmpty = true;
        for (const auto& probe : probes)
        {
            readersRetired = readersRetired && probe->realtimeGraphAudioReaders.load(std::memory_order_seq_cst) == 0;
            cachesEmpty = cachesEmpty && probe->parallelNAMGraphCandidateGeneration.load(std::memory_order_acquire) == 0;
        }
        const auto statistics = [] (std::vector<double> samples)
        {
            std::sort(samples.begin(), samples.end());
            auto* values = new juce::DynamicObject();
            const auto percentile = [&] (double fraction)
            {
                return samples[static_cast<size_t>(fraction * static_cast<double>(samples.size() - 1))];
            };
            values->setProperty("p50Microseconds", percentile(0.5));
            values->setProperty("p95Microseconds", percentile(0.95));
            values->setProperty("p99Microseconds", percentile(0.99));
            return juce::var(values);
        };
        const auto expectedQueries = static_cast<juce::int64>(trackCount) * callbackBatches;
        std::vector<std::unique_ptr<juce::AudioBuffer<float>>> blocks;
        for (auto& probe : probes)
        {
            probe->prepareToPlay(48000.0, 8);
            auto block = std::make_unique<juce::AudioBuffer<float>>(2, 8); block->clear();
            blocks.push_back(std::move(block));
        }
        std::vector<double> generalDSPTimes, tinyDSPTimes;
        generalDSPTimes.reserve(callbackBatches); tinyDSPTimes.reserve(callbackBatches);
        juce::MidiBuffer emptyMIDI;
        bool finiteDSP = true;
        for (int batch = 0; batch < callbackBatches; ++batch)
        {
            const auto general = [&]
            {
                const auto start = juce::Time::getHighResolutionTicks();
                for (size_t track = 0; track < probes.size(); ++track)
                {
                    finiteDSP = ProcessorSafety::isFinite(*blocks[track]) && finiteDSP;
                    probes[track]->processBlockInternal(*blocks[track], emptyMIDI);
                }
                generalDSPTimes.push_back(static_cast<double>(juce::Time::getHighResolutionTicks() - start) * toMicroseconds);
            };
            const auto tiny = [&]
            {
                const auto start = juce::Time::getHighResolutionTicks();
                for (size_t track = 0; track < probes.size(); ++track)
                    finiteDSP = probes[track]->tryProcessBlock(*blocks[track], emptyMIDI) && finiteDSP;
                tinyDSPTimes.push_back(static_cast<double>(juce::Time::getHighResolutionTicks() - start) * toMicroseconds);
            };
            if ((batch & 1) == 0) { general(); tiny(); }
            else { tiny(); general(); }
        }
        juce::uint64 tinyBlocks = 0;
        for (auto& probe : probes) { tinyBlocks += probe->tinyEmptyGraphProcessedBlocks; probe->releaseResources(); }
        auto* evidence = new juce::DynamicObject();
        evidence->setProperty("pass", guardedSum == 0 && cachedSum == 0 && cachesEmpty && readersRetired
            && guardedEpochEntries == expectedQueries && cachedQueries == expectedQueries && finiteDSP
            && tinyBlocks == static_cast<juce::uint64>(expectedQueries));
        evidence->setProperty("trackCount", trackCount);
        evidence->setProperty("blockSize", 8); evidence->setProperty("sampleRate", 48000);
        evidence->setProperty("callbackBatches", callbackBatches);
        evidence->setProperty("referenceReaderEpochEntries", guardedEpochEntries);
        evidence->setProperty("cachedDiscoveryQueries", cachedQueries);
        evidence->setProperty("emptyGraphResultParity", guardedSum == cachedSum);
        evidence->setProperty("allReaderEpochsRetired", readersRetired);
        evidence->setProperty("guardedReferenceBatch", statistics(std::move(guardedTimes)));
        evidence->setProperty("cachedDiscoveryBatch", statistics(std::move(cachedTimes)));
        evidence->setProperty("generalTrackDSPBatch", statistics(std::move(generalDSPTimes)));
        evidence->setProperty("tinyEmptyTrackDSPBatch", statistics(std::move(tinyDSPTimes)));
        evidence->setProperty("tinyTrackDSPBlocks", static_cast<juce::int64>(tinyBlocks));
        evidence->setProperty("timingClassification", "diagnostic_only; discovery microbenchmark, not hardware callback timing");
        return juce::var(evidence);
    }();
    bool automationOrderParity = true;
    int automationCases = 0;
    for (const auto mode : { AutomationMode::Off, AutomationMode::Read, AutomationMode::Write, AutomationMode::Touch, AutomationMode::Latch })
        for (int touchState = 0; touchState < 3; ++touchState)
            for (int dataState = 0; dataState < 5; ++dataState)
                for (bool forceRead : { false, true })
                    for (const auto interpolation : { AutomationInterpolation::Discrete, AutomationInterpolation::Linear, AutomationInterpolation::Exponential })
                    {
                        AutomationList lane;
                        lane.setDefaultValue(0.3f); lane.setMode(mode); lane.setInterpolation(interpolation);
                        if (touchState > 0) lane.beginTouch();
                        if (touchState > 1) lane.endTouch();
                        if (dataState == 1 || dataState == 4) lane.setPoints({ { 0.0, 0.2f }, { 1.0, 0.7f } });
                        if (dataState == 2 || dataState == 4) lane.setPreviewValue(0.4f);
                        if (dataState == 3 || dataState == 4) lane.setWrittenValue(0.6f);
                        serial->setForceAutomationReadForProcessing(forceRead);
                        const bool before = serial->shouldApplyAutomation(lane) && lane.hasPlaybackData();
                        const bool after = lane.hasPlaybackData() && serial->shouldApplyAutomation(lane);
                        const bool expectedMode = forceRead ? mode != AutomationMode::Off
                            : mode == AutomationMode::Read || (mode == AutomationMode::Touch && touchState != 1)
                                || (mode == AutomationMode::Latch && touchState == 0);
                        const bool expected = dataState >= 2 || (dataState == 1 && expectedMode);
                        std::array<float, 8> reference, candidate;
                        reference.fill(0.5f); candidate.fill(0.5f);
                        if (before) lane.evalBlock(0.75, sampleRate, 8, reference.data());
                        if (after) lane.evalBlock(0.75, sampleRate, 8, candidate.data());
                        automationOrderParity = before == after && after == expected && reference == candidate && automationOrderParity;
                        ++automationCases;
                    }
    serial->setForceAutomationReadForProcessing(false);
    const auto tinyRegression = []
    {
        bool exact = true, dispatch = true, preFaderPrepared = true;
        juce::var firstMismatch;
        int blocks = 0;
        juce::uint64 fastBlocks = 0;
        const auto equalBuffer = [] (const juce::AudioBuffer<float>& a, const juce::AudioBuffer<float>& b)
        {
            if (a.getNumChannels() != b.getNumChannels() || a.getNumSamples() != b.getNumSamples()) return false;
            for (int channel = 0; channel < a.getNumChannels(); ++channel)
                for (int sample = 0; sample < a.getNumSamples(); ++sample)
                    if (a.getSample(channel, sample) != b.getSample(channel, sample)) return false;
            return true;
        };
        for (int scenario = 0; scenario < 10; ++scenario)
        {
            auto reference = std::make_unique<TrackProcessor>(), candidate = std::make_unique<TrackProcessor>();
            const auto configure = [scenario, &preFaderPrepared] (TrackProcessor& track)
            {
                track.setRecordArmed(true); track.setInputMonitoring(true);
                track.setVolume(-4.0f); track.setPan(0.37f); track.setTrimVolume(-2.0f);
                track.setStereoWidth(143.0f); track.setPhaseInvert(true); track.setDCOffsetRemoval(true);
                track.setPanLaw(PanLaw::Minus4_5dB);
                if (scenario == 1 || scenario == 9)
                {
                    for (auto* lane : { &track.volumeAutomation, &track.panAutomation, &track.widthAutomation,
                                       &track.trimVolumeAutomation, &track.muteAutomation })
                    {
                        lane->setMode(scenario == 9 ? AutomationMode::Write : AutomationMode::Read);
                        lane->setPoints({ {0.0, 0.0f}, {0.004, 0.5f}, {0.012, 0.0f} });
                    }
                    track.setForceAutomationReadForProcessing(scenario == 9);
                }
                if (scenario == 2)
                {
                    track.volumeAutomation.setPreviewValue(-3.0f);
                    track.panAutomation.setWrittenValue(-0.25f);
                    track.trimVolumeAutomation.setWrittenValue(1.5f);
                }
                if (scenario == 3) track.setChannelStripEQParam(1, 3.0f);
                if (scenario == 4)
                {
                    track.preFXVolumeAutomation.setMode(AutomationMode::Read);
                    track.preFXVolumeAutomation.setPoints({ {0, -3.0f}, {1, -1.0f} });
                }
                if (scenario == 5) track.addSend("tiny-parity-destination");
                if (scenario == 6) track.setTrackType(TrackType::MIDI);
                if (scenario == 7) track.setTrackType(TrackType::Instrument);
                if (scenario == 8) track.araFXIndexForRealtime.store(0, std::memory_order_release);
                track.prepareToPlay(48000.0, 16);
                // Exercise both new allocation and reused storage. Otherwise a
                // zero-filled allocator page could hide a missing initialization.
                for (int pass = 0; pass < 2; ++pass)
                {
                    for (int channel = 0; channel < track.preFaderBuffer.getNumChannels(); ++channel)
                        for (int sample = 0; sample < track.preFaderBuffer.getNumSamples(); ++sample)
                            preFaderPrepared = track.preFaderBuffer.getSample(channel, sample) == 0.0f && preFaderPrepared;
                    if (pass == 0)
                    {
                        track.preFaderBuffer.setSample(0, 0, 0.25f);
                        track.prepareToPlay(48000.0, 16);
                    }
                }
            };
            configure(*reference); configure(*candidate);
            for (int block = 0; block < 192; ++block)
            {
                const int samples = block % 3 == 0 ? 1 : block % 3 == 1 ? 8 : 16;
                juce::AudioBuffer<float> expected(2, samples), actual(2, samples);
                for (int channel = 0; channel < 2; ++channel)
                    for (int sample = 0; sample < samples; ++sample)
                        expected.setSample(channel, sample, 0.04f * static_cast<float>((block + sample * 3 + channel * 7) % 17 - 8));
                actual.makeCopyOf(expected);
                juce::MidiBuffer expectedMIDI, actualMIDI;
                expectedMIDI.addEvent(juce::MidiMessage::controllerEvent(2, 7, 99), 0);
                if (block == 0) expectedMIDI.addEvent(juce::MidiMessage::noteOn(2, 64, juce::uint8{80}), 0);
                if (block == 48) expectedMIDI.addEvent(juce::MidiMessage::noteOff(2, 64), 0);
                actualMIDI = expectedMIDI;
                for (auto* track : { reference.get(), candidate.get() })
                {
                    track->setCurrentBlockPosition(static_cast<double>(block * 8) / 48000.0);
                    track->setMute((block % 32) >= 28);
                    if (block % 48 == 0) track->setPDCDelay((block / 48) % 2 == 0 ? 0 : 13);
                    if (scenario == 3 && (block == 16 || block == 64)) track->setChannelStripEQEnabled(block == 16);
                }
                reference->processBlockInternal(expected, expectedMIDI);
                const bool processed = candidate->tryProcessBlock(actual, actualMIDI);
                const auto check = [&] (const char* field, bool matches)
                {
                    if (!matches && firstMismatch.isVoid())
                    {
                        auto* detail = new juce::DynamicObject();
                        detail->setProperty("scenario", scenario);
                        detail->setProperty("block", block);
                        detail->setProperty("samples", samples);
                        detail->setProperty("field", field);
                        firstMismatch = juce::var(detail);
                    }
                    exact = matches && exact;
                };
                check("processed", processed);
                check("audio", equalBuffer(expected, actual));
                check("currentRMS", reference->currentRMS.load() == candidate->currentRMS.load());
                check("meterPeakAccum", reference->meterPeakAccum == candidate->meterPeakAccum);
                check("meterSampleCount", reference->meterSampleCount == candidate->meterSampleCount);
                check("clipLatched", reference->clipLatched.load() == candidate->clipLatched.load());
                check("preFaderBuffer", equalBuffer(reference->preFaderBuffer, candidate->preFaderBuffer));
                auto actualEvent = actualMIDI.begin();
                check("midiEventCount", expectedMIDI.getNumEvents() == actualMIDI.getNumEvents());
                for (const auto expectedEvent : expectedMIDI)
                {
                    if (actualEvent == actualMIDI.end()) { check("midiEvents", false); break; }
                    const auto value = *actualEvent++;
                    check("midiEvents", expectedEvent.samplePosition == value.samplePosition && expectedEvent.numBytes == value.numBytes
                        && std::memcmp(expectedEvent.data, value.data, static_cast<size_t>(expectedEvent.numBytes)) == 0);
                }
                ++blocks;
            }
            const bool expectedFast = scenario <= 3 || scenario == 9;
            dispatch = (candidate->tinyEmptyGraphProcessedBlocks > 0) == expectedFast && dispatch;
            fastBlocks += candidate->tinyEmptyGraphProcessedBlocks;
            reference->releaseResources(); candidate->releaseResources();
        }
        auto* evidence = new juce::DynamicObject();
        evidence->setProperty("pass", exact && dispatch && preFaderPrepared);
        evidence->setProperty("preFaderClearedOnPrepareAndReprepare", preFaderPrepared);
        evidence->setProperty("exactAudioMidiMeterAndPreFaderParity", exact);
        evidence->setProperty("firstMismatch", firstMismatch);
        evidence->setProperty("eligibilityAndFallbackDispatch", dispatch);
        evidence->setProperty("blocks", blocks);
        evidence->setProperty("fastBlocks", static_cast<juce::int64>(fastBlocks));
        evidence->setProperty("scope", "1/8/16-sample stereo input; static/automated/preview/written/forced gains, spatial controls, mute, PDC changes, strip EQ power ramps; pre-FX/send/MIDI/instrument/ARA fallbacks. No hardware timing or listening claim.");
        return juce::var(evidence);
    }();
    struct NameProbeRack final : OpenStudioNAMRack
    {
        mutable int nameReads = 0;
        const juce::String getName() const override { ++nameReads; return OpenStudioNAMRack::getName(); }
    };
    bool configured = serial->addTrackFX(std::make_unique<NameProbeRack>(), sampleRate, capacity)
        && parallel->addTrackFX(std::make_unique<NameProbeRack>(), sampleRate, capacity)
        && serial->addInputFX(std::make_unique<OpenStudioEQ>(), sampleRate, capacity);
    // A bypassed, zero-latency non-NAM input slot preserves the signal but
    // forces the serial reference through general CLAP/instrument discovery.
    // Compare that path with the native-only classification shortcut.
    if (configured) serial->bypassInputFX(0, true);
    serial->prepareToPlay(sampleRate, capacity);
    parallel->prepareToPlay(sampleRate, capacity);
    auto* serialRack = dynamic_cast<NameProbeRack*>(serial->getTrackFXProcessor(0));
    auto* parallelRack = dynamic_cast<NameProbeRack*>(parallel->getTrackFXProcessor(0));
    configured = configured && serialRack != nullptr && parallelRack != nullptr;
    if (configured) { serialRack->nameReads = 0; parallelRack->nameReads = 0; }
#if JUCE_WINDOWS && JUCE_DEBUG
    TrackCallbackHeapProbe::allocations = TrackCallbackHeapProbe::frees = 0;
    TrackCallbackHeapProbe::previous = _CrtSetAllocHook(TrackCallbackHeapProbe::hook);
#endif
    const auto processedBlocks = [] (const OpenStudioNAMRack* rack)
    {
        return rack != nullptr ? static_cast<juce::int64>(
            rack->getDiagnosticState().getProperty("processedBlockCount", -1)) : -1;
    };
    const auto sameAudio = [] (const juce::AudioBuffer<float>& left, const juce::AudioBuffer<float>& right)
    {
        if (left.getNumChannels() != right.getNumChannels() || left.getNumSamples() != right.getNumSamples())
            return false;
        for (int channel = 0; channel < left.getNumChannels(); ++channel)
            for (int sample = 0; sample < left.getNumSamples(); ++sample)
                if (left.getSample(channel, sample) != right.getSample(channel, sample))
                    return false;
        return true;
    };
    bool parity = configured && serial->getParallelNAMGraphGeneration() == 0
        && parallel->getParallelNAMGraphGeneration() != 0;
    juce::int64 blockCount = 0;
    for (int iteration = 0; iteration < 32 && configured; ++iteration)
    {
        for (int length : {1, 8, 16})
        {
            juce::AudioBuffer<float> reference(2, length), candidate(2, length);
            for (int channel = 0; channel < 2; ++channel)
                for (int sample = 0; sample < length; ++sample)
                    reference.setSample(channel, sample, 0.025f * static_cast<float>((sample + iteration + channel) % 7 - 3));
            candidate.makeCopyOf(reference);
            juce::MidiBuffer referenceMidi, candidateMidi;
            serial->setCurrentBlockPosition(static_cast<double>(iteration) * capacity / sampleRate);
            parallel->setCurrentBlockPosition(static_cast<double>(iteration) * capacity / sampleRate);
            const auto generation = parallel->getParallelNAMGraphGeneration();
#if JUCE_WINDOWS && JUCE_DEBUG
            TrackCallbackHeapProbe::active = true;
#endif
            parity = serial->tryProcessBlock(reference, referenceMidi)
                && parallel->tryProcessBlockParallel(candidate, candidateMidi, generation)
                && sameAudio(reference, candidate) && parity;
#if JUCE_WINDOWS && JUCE_DEBUG
            TrackCallbackHeapProbe::active = false;
#endif
            ++blockCount;
        }
    }
    bool callbackHeapQuiet = true;
#if JUCE_WINDOWS && JUCE_DEBUG
    _CrtSetAllocHook(TrackCallbackHeapProbe::previous);
    callbackHeapQuiet = TrackCallbackHeapProbe::allocations == 0 && TrackCallbackHeapProbe::frees == 0;
#endif
    const bool noCallbackNameReads = configured && serialRack->nameReads == 0 && parallelRack->nameReads == 0;
    parity = parity && processedBlocks(serialRack) == blockCount && processedBlocks(parallelRack) == blockCount;

    juce::AudioBuffer<float> input(2, capacity);
    for (int channel = 0; channel < 2; ++channel)
        juce::FloatVectorOperations::fill(input.getWritePointer(channel), 0.125f, capacity);
    const auto rejectsUnchanged = [&] (uint64 generation)
    {
        juce::AudioBuffer<float> candidate;
        candidate.makeCopyOf(input);
        juce::MidiBuffer midi;
        midi.addEvent(juce::MidiMessage::noteOn(1, 60, juce::uint8{100}), 0);
        const auto before = processedBlocks(parallelRack);
        return !parallel->tryProcessBlockParallel(candidate, midi, generation)
            && sameAudio(input, candidate) && midi.getNumEvents() == 1
            && processedBlocks(parallelRack) == before;
    };
    const auto originalGeneration = parallel->getParallelNAMGraphGeneration();
    const bool zeroRejected = rejectsUnchanged(0);
    parallel->bypassTrackFX(0, true);
    const auto bypassGeneration = parallel->getParallelNAMGraphGeneration();
    const bool staleRejected = originalGeneration != 0 && bypassGeneration != originalGeneration
        && rejectsUnchanged(originalGeneration);
    parallel->bypassTrackFX(0, false);
    const auto currentGeneration = parallel->getParallelNAMGraphGeneration();
    parallel->setTrackType(TrackType::MIDI);
    const bool midiRejected = parallel->getParallelNAMGraphGeneration() == 0 && rejectsUnchanged(currentGeneration);
    parallel->setTrackType(TrackType::Instrument);
    const bool instrumentRejected = parallel->getParallelNAMGraphGeneration() == 0 && rejectsUnchanged(currentGeneration);
    parallel->setTrackType(TrackType::Audio);
    parallel->araFXIndexForRealtime.store(0, std::memory_order_release);
    const bool araRejected = parallel->getParallelNAMGraphGeneration() == 0 && rejectsUnchanged(currentGeneration);
    parallel->araFXIndexForRealtime.store(-1, std::memory_order_release);

    bool busyRejected = false;
    {
        juce::WaitableEvent lockHeld, releaseLock;
        std::thread control([&]
        {
            const juce::ScopedLock lock(parallel->getCallbackLock());
            lockHeld.signal();
            releaseLock.wait(2000);
        });
        if (lockHeld.wait(2000))
            busyRejected = rejectsUnchanged(currentGeneration);
        releaseLock.signal();
        control.join();
    }
    struct NameOnlyNAMPretender final : OpenStudioEQ
    {
        const juce::String getName() const override { return "OpenStudio NAM Rack"; }
    };
    const bool nonNAMAdded = parallel->addInputFX(std::make_unique<NameOnlyNAMPretender>(), sampleRate, capacity);
    const bool nonNAMRejected = nonNAMAdded && parallel->getParallelNAMGraphGeneration() == 0
        && rejectsUnchanged(currentGeneration);
    parallel->bypassInputFX(0, true);
    const bool bypassedNonNAMRejected = parallel->getParallelNAMGraphGeneration() == 0;
    parallel->removeInputFX(0);
    const bool eligibilityRecovered = parallel->getParallelNAMGraphGeneration() != 0;
    parallel->releaseResources();
    const bool releasedRejected = rejectsUnchanged(parallel->getParallelNAMGraphGeneration());
    parallel->removeTrackFX(0);
    const bool emptyPublicationCleared = parallel->getParallelNAMGraphGeneration() == 0;
    const auto nativePreparation = []
    {
        struct OtherProcessor final : OpenStudioEQ
        {
            // A matching display name must not select the native preparation policy.
            const juce::String getName() const override { return "OpenStudio NAM Rack"; }
            void prepareToPlay(double rate, int block) override
            { lastPreparedBlock = block; OpenStudioEQ::prepareToPlay(rate, block); }
            int lastPreparedBlock = 0;
        };
        auto track = std::make_unique<TrackProcessor>();
        auto input = std::make_unique<OpenStudioNAMRack>();
        auto output = std::make_unique<OpenStudioNAMRack>();
        auto otherInput = std::make_unique<OtherProcessor>();
        auto otherOutput = std::make_unique<OtherProcessor>();
        auto* inputRack = input.get(); auto* outputRack = output.get();
        auto* inputOther = otherInput.get(); auto* outputOther = otherOutput.get();
        bool preparation = track->addInputFX(std::move(input), 48000.0, 8)
            && track->addTrackFX(std::move(output), 48000.0, 8)
            && track->addInputFX(std::move(otherInput), 48000.0, 8)
            && track->addTrackFX(std::move(otherOutput), 48000.0, 8);
        const auto matches = [&](int block)
        {
            return static_cast<int>(inputRack->getDiagnosticState()["preparedBlockSize"]) == block
                && static_cast<int>(outputRack->getDiagnosticState()["preparedBlockSize"]) == block
                && inputOther->lastPreparedBlock == juce::jmax(512, block)
                && outputOther->lastPreparedBlock == juce::jmax(512, block);
        };
        preparation = preparation && matches(8);
        for (int block : {8, 16, 64, 512, 1024, 8})
        {
            track->prepareToPlay(48000.0, block);
            preparation = matches(block) && preparation;
            track->setInputFXPrecisionOverride(0, true);
            track->setTrackFXPrecisionOverride(0, true);
            preparation = matches(block) && preparation;
            track->setProcessingPrecisionMode(ProcessingPrecisionMode::Hybrid64);
            preparation = matches(block) && preparation;
            track->setProcessingPrecisionMode(ProcessingPrecisionMode::Float32);
            preparation = matches(block) && preparation;
        }
        track->releaseResources();

        float maximumDifference = 0.0f, referencePeak = 0.0f;
        bool convolutionParity = true, zeroLatency = true;
        int comparedSamples = 0;
        // Same JUCE cabinet algorithm and IR normalization, changing only its
        // prepared maximum block. Include mono/stereo IRs, dual-mono selection,
        // source-rate conversion, an impulse, signal and the complete tail.
        for (int mode : {0, 1, 2})
            for (int block : {8, 16, 64})
            {
                juce::AudioBuffer<float> ir(mode == 0 ? 1 : 2, 1537);
                for (int channel = 0; channel < ir.getNumChannels(); ++channel)
                    for (int frame = 0; frame < ir.getNumSamples(); ++frame)
                        ir.setSample(channel, frame, frame == 0 ? 0.8f
                            : 0.06f * std::sin(static_cast<float>(frame) * (0.071f + channel * 0.019f))
                                * std::exp(-static_cast<float>(frame) / 300.0f));
                juce::dsp::Convolution reference {juce::dsp::Convolution::NonUniform {256}};
                juce::dsp::Convolution candidate {juce::dsp::Convolution::NonUniform {256}};
                const auto stereo = mode == 2 ? juce::dsp::Convolution::Stereo::no
                                              : juce::dsp::Convolution::Stereo::yes;
                for (auto* convolution : {&reference, &candidate})
                    convolution->loadImpulseResponse(juce::AudioBuffer<float>(ir), 44100.0, stereo,
                        juce::dsp::Convolution::Trim::yes, juce::dsp::Convolution::Normalise::yes);
                reference.prepare({48000.0, 512, 2});
                candidate.prepare({48000.0, static_cast<juce::uint32>(block), 2});
                zeroLatency = reference.getLatency() == 0 && candidate.getLatency() == 0 && zeroLatency;
                juce::AudioBuffer<float> expected(2, block), actual(2, block);
                for (int offset = 0; offset < 6144; offset += block)
                {
                    for (int channel = 0; channel < 2; ++channel)
                        for (int frame = 0; frame < block; ++frame)
                        {
                            const int absoluteFrame = offset + frame;
                            const float value = absoluteFrame == 0 ? 0.2f
                                : absoluteFrame < 2048 ? 0.1f * std::sin(absoluteFrame * (0.031f + channel * 0.007f)) : 0.0f;
                            expected.setSample(channel, frame, value); actual.setSample(channel, frame, value);
                        }
                    auto expectedBlock = juce::dsp::AudioBlock<float>(expected);
                    auto actualBlock = juce::dsp::AudioBlock<float>(actual);
                    reference.process(juce::dsp::ProcessContextReplacing<float>(expectedBlock));
                    candidate.process(juce::dsp::ProcessContextReplacing<float>(actualBlock));
                    for (int channel = 0; channel < 2; ++channel)
                        for (int frame = 0; frame < block; ++frame)
                        {
                            const float wanted = expected.getSample(channel, frame), got = actual.getSample(channel, frame);
                            convolutionParity = std::isfinite(wanted) && std::isfinite(got) && convolutionParity;
                            maximumDifference = juce::jmax(maximumDifference, std::abs(wanted - got));
                            referencePeak = juce::jmax(referencePeak, std::abs(wanted));
                            ++comparedSamples;
                        }
                }
            }
        auto* evidence = new juce::DynamicObject();
        evidence->setProperty("pass", preparation && convolutionParity && zeroLatency
            && referencePeak > 0.01f && maximumDifference < 0.00002f);
        evidence->setProperty("nativeHostSizeAndOtherProcessorReserve", preparation);
        evidence->setProperty("zeroAddedConvolutionLatency", zeroLatency);
        evidence->setProperty("maximumPCMError", maximumDifference);
        evidence->setProperty("comparedSamples", comparedSamples);
        evidence->setProperty("scope", "Insertion, device/render-size reprepare and precision changes; native NAM gets actual capacity, other processors retain >=512. Cabinet impulse/signal/tail parity within 2e-5; no audition or hardware capacity claim.");
        return juce::var(evidence);
    }();
    auto* result = new juce::DynamicObject();
    result->setProperty("pass", static_cast<bool>(bypassHistoryRegression["pass"]) && noCallbackNameReads && callbackHeapQuiet && static_cast<bool>(nativePreparation["pass"]) && static_cast<bool>(tinyRegression["pass"]) && automationOrderParity && static_cast<bool>(probeRegression["pass"]) && emptyRejected && zeroRejected && parity && staleRejected && midiRejected
        && instrumentRejected && araRejected && busyRejected && nonNAMRejected && bypassedNonNAMRejected
        && eligibilityRecovered && releasedRejected && emptyPublicationCleared);
    result->setProperty("emptyAndZeroRejected", emptyRejected && zeroRejected);
    result->setProperty("bypassHistoryBlockCopy", bypassHistoryRegression);
    result->setProperty("nativeNAMCallbackDoesNotReadDisplayNames", noCallbackNameReads);
#if JUCE_WINDOWS && JUCE_DEBUG
    result->setProperty("nativeNAMCallbackHeapQuiet", callbackHeapQuiet);
    result->setProperty("nativeNAMCallbackAllocations", TrackCallbackHeapProbe::allocations);
    result->setProperty("nativeNAMCallbackFrees", TrackCallbackHeapProbe::frees);
#else
    result->setProperty("nativeNAMCallbackHeapProbe", "not_asserted: requires Windows Debug CRT");
#endif
    result->setProperty("nativeNAMBlockPreparation", nativePreparation);
    result->setProperty("eightSampleDiscovery", probeRegression);
    result->setProperty("automationDataFirstExactParity", automationOrderParity);
    result->setProperty("automationEightSampleCases", automationCases);
    result->setProperty("tinyEmptyGraph", tinyRegression);
    result->setProperty("serialWorkerExactParity", parity);
    result->setProperty("parityBlocks", blockCount);
    result->setProperty("staleGenerationRejectedWithoutProcessing", staleRejected);
    result->setProperty("midiInstrumentAndARARejected", midiRejected && instrumentRejected && araRejected);
    result->setProperty("busyControlLockRejectedWithoutProcessing", busyRejected);
    result->setProperty("nonNAMIdentityAndBypassRejected", nonNAMRejected && bypassedNonNAMRejected);
    result->setProperty("eligibilityRecovered", eligibilityRecovered);
    result->setProperty("releasedCapacityRejected", releasedRejected);
    result->setProperty("emptyPublicationClearsCandidate", emptyPublicationCleared);
    result->setProperty("scope", "Device-free graph eligibility and single-owner entrypoint contracts; scheduler timing and concurrent lifecycle qualification are separate.");
    return juce::var(result);
}

void TrackProcessor::resetEmptyGraphTailState() noexcept
{
    realtimeFXTailActive.store(false, std::memory_order_release);
    realtimeFXTailResetPending.store(false, std::memory_order_release);
    realtimeFXTailHardSamplesRemaining = 0;
    realtimeFXTailMinimumSamplesRemaining = 0;
    realtimeFXTailQuietSamples = 0;
    realtimeFXTailLastPublishedBudgetSamples = 0;
    realtimeFXPreviousBlockHadInput = false;
}

void TrackProcessor::processTrackPDC(juce::AudioBuffer<float>& buffer)
{
    const int bufferChannels = buffer.getNumChannels();
    // Apply Plugin Delay Compensation (PDC) before FX chains. A model-rate
    // change can alter another track's compensation by tens of samples. A
    // hard DelayLine::setDelay() repeats or drops that history at one sample
    // and sounds like a click, so crossfade the two already-warm integer taps.
    if (pdcDelayDirty.exchange(false, std::memory_order_acq_rel))
    {
        pdcPendingDelaySamples =
            juce::jlimit(
                0,
                pdcDelayLine
                    .getMaximumDelayInSamples(),
                pdcDelaySamples.load(
                    std::memory_order_relaxed));
    }

    // Process even at zero delay so the ring buffer always contains current
    // audio. A later 0 -> positive PDC change then cannot replay stale samples.
    const auto beginPendingPDCTransition =
        [this] () noexcept
    {
        if (pdcTransitionSamplesRemaining <= 0
            && pdcPendingDelaySamples
                   != pdcCurrentDelaySamples)
        {
            pdcTargetDelaySamples =
                pdcPendingDelaySamples;
            pdcTransitionSamplesRemaining =
                pdcTransitionSamplesTotal;
        }
    };
    beginPendingPDCTransition();
    if (pdcTransitionSamplesRemaining <= 0)
    {
        for (int channel = 0; channel < juce::jmin(2, bufferChannels); ++channel)
            pdcDelayLine.processChannel(channel, buffer.getWritePointer(channel), buffer.getNumSamples());
        return;
    }
    auto* const* channels = buffer.getArrayOfWritePointers();
    for (int sample = 0;
         sample < buffer.getNumSamples();
         ++sample)
    {
        float transitionMix = 0.0f;
        const bool transitioning =
            pdcTransitionSamplesRemaining > 0;
        if (transitioning)
        {
            const float linearProgress =
                1.0f
                - static_cast<float>(
                      pdcTransitionSamplesRemaining
                      - 1)
                    / static_cast<float>(
                          pdcTransitionSamplesTotal);
            transitionMix =
                linearProgress
                * linearProgress
                * (3.0f
                   - 2.0f
                       * linearProgress);
        }

        for (int channel = 0;
             channel < juce::jmin(2, bufferChannels);
             ++channel)
        {
            const float input = channels[channel][sample];
            pdcDelayLine.pushSample(
                channel, input);
            if (transitioning)
            {
                const float previousTap =
                    pdcDelayLine.popSample(
                        channel,
                        static_cast<float>(
                            pdcCurrentDelaySamples),
                        false);
                const float nextTap =
                    pdcDelayLine.popSample(
                        channel,
                        static_cast<float>(
                            pdcTargetDelaySamples),
                        true);
                channels[channel][sample] = previousTap
                        + (nextTap - previousTap)
                            * transitionMix;
            }
            else
            {
                channels[channel][sample] = pdcDelayLine.popSample(channel);
            }
        }

        if (transitioning)
        {
            --pdcTransitionSamplesRemaining;
            if (pdcTransitionSamplesRemaining
                <= 0)
            {
                pdcCurrentDelaySamples =
                    pdcTargetDelaySamples;
                pdcDelayLine.setDelay(
                    static_cast<float>(
                        pdcCurrentDelaySamples));
                beginPendingPDCTransition();
            }
        }
    }

}

juce::var TrackProcessor::runPreparedPDCRegression()
{
    // Exercise the production helper/prepare/reset paths against the previous
    // JUCE-backed implementation. This fixture never enters plugin/device I/O.
    struct ReferencePDC
    {
        juce::dsp::DelayLine<float> line { 96000 };
        int requested = 0, current = 0, target = 0, pending = 0, remaining = 0, total = 1;
        bool dirty = false;
        void prepare(double rate)
        {
            line.prepare({ rate, 512, 2 }); current = target = pending = requested;
            remaining = 0; total = juce::jmax(1, juce::roundToInt(rate * 0.020));
            line.setDelay(static_cast<float>(current));
        }
        void request(int delay) { if (delay != requested) { requested = delay; dirty = true; } }
        void reset()
        {
            line.reset(); current = target = pending = requested; remaining = 0;
            line.setDelay(static_cast<float>(current)); dirty = false;
        }
        void process(juce::AudioBuffer<float>& buffer)
        {
            if (dirty) { pending = juce::jlimit(0, line.getMaximumDelayInSamples(), requested); dirty = false; }
            const auto begin = [&] { if (remaining <= 0 && pending != current) { target = pending; remaining = total; } };
            begin();
            for (int sample = 0; sample < buffer.getNumSamples(); ++sample)
            {
                const bool transitioning = remaining > 0;
                const float progress = transitioning ? 1.0f - static_cast<float>(remaining - 1) / static_cast<float>(total) : 0.0f;
                const float mix = progress * progress * (3.0f - 2.0f * progress);
                for (int channel = 0; channel < juce::jmin(2, buffer.getNumChannels()); ++channel)
                {
                    line.pushSample(channel, buffer.getSample(channel, sample));
                    if (transitioning)
                    {
                        const float before = line.popSample(channel, static_cast<float>(current), false);
                        const float after = line.popSample(channel, static_cast<float>(target), true);
                        buffer.setSample(channel, sample, before + (after - before) * mix);
                    }
                    else buffer.setSample(channel, sample, line.popSample(channel));
                }
                if (transitioning && --remaining <= 0)
                {
                    current = target; line.setDelay(static_cast<float>(current)); begin();
                }
            }
        }
    } reference;
    auto actual = std::make_unique<TrackProcessor>();
    juce::AudioBuffer<float> actualBlock(2, 512), referenceBlock(2, 512);
    constexpr int lengths[] { 1, 8, 16, 512 };
    constexpr int requestedTaps[] { 1, 6, 128, 96000, 0, 6, 128, 0 };
    constexpr int requestFrames[] { 16000, 32000, 48000, 112000, 144000, 160000, 176000, 192000 };
    bool exact = true, states = true;
    int comparedBlocks = 0; juce::int64 comparedSamples = 0;
    for (const double rate : { 48000.0, 44100.0 })
    {
        actual->setPDCDelay(0); reference.request(0);
        actual->prepareToPlay(rate, 512); reference.prepare(rate);
        int frame = 0, requestIndex = 0;
        while (frame < 200123)
        {
            if (requestIndex < static_cast<int>(std::size(requestedTaps)) && frame >= requestFrames[requestIndex])
            {
                actual->setPDCDelay(requestedTaps[requestIndex]); reference.request(requestedTaps[requestIndex]); ++requestIndex;
            }
            // Queue another target before a ramp finishes; the production
            // helper must finish its existing ramp and consume the latest one.
            if (requestIndex == 3 && actual->pdcTransitionSamplesRemaining > 0 && (comparedBlocks % 7) == 0)
            { actual->setPDCDelay(6); reference.request(6); }
            const int count = juce::jmin(lengths[comparedBlocks % 4], 200123 - frame);
            const int channels = (comparedBlocks % 11) == 0 ? 1 : 2;
            actualBlock.setSize(channels, count, false, false, true);
            referenceBlock.setSize(channels, count, false, false, true);
            for (int channel = 0; channel < channels; ++channel)
                for (int sample = 0; sample < count; ++sample)
                {
                    const float input = static_cast<float>(((frame + sample + channel * 11) % 127) - 63) / 256.0f;
                    actualBlock.setSample(channel, sample, input); referenceBlock.setSample(channel, sample, input);
                }
            actual->processTrackPDC(actualBlock); reference.process(referenceBlock);
            for (int channel = 0; channel < channels; ++channel)
                exact = std::memcmp(actualBlock.getReadPointer(channel), referenceBlock.getReadPointer(channel),
                    static_cast<size_t>(count) * sizeof(float)) == 0 && exact;
            states = actual->pdcCurrentDelaySamples == reference.current && actual->pdcTargetDelaySamples == reference.target
                && actual->pdcPendingDelaySamples == reference.pending && actual->pdcTransitionSamplesRemaining == reference.remaining && states;
            frame += count; ++comparedBlocks; comparedSamples += static_cast<juce::int64>(count) * channels;
            if (frame >= 144000 && frame - count < 144000) { actual->resetPDCDelayState(); reference.reset(); }
        }
        actual->releaseResources();
    }
    auto* result = new juce::DynamicObject();
    result->setProperty("pass", exact && states);
    result->setProperty("exactPCMParity", exact); result->setProperty("transitionStateParity", states);
    result->setProperty("comparedBlocks", comparedBlocks); result->setProperty("comparedChannelSamples", comparedSamples);
    result->setProperty("scope", "Production TrackProcessor PDC helper and prepare/reset paths versus prior JUCE Linear reference; 1/8/16/512 blocks, mono/stereo, tap changes, warm history and 48/44.1 kHz reprepare. No hardware or audible-quality acceptance.");
    return juce::var(result);
}

float TrackProcessor::processTrackOutput(juce::AudioBuffer<float>& buffer, bool capturePreFader,
                                        double blockTimeSeconds, double processingSampleRate, PanLaw blockPanLaw,
                                        OfflineBalance* balance)
{
    const int bufferChannels = buffer.getNumChannels(), numSamps = buffer.getNumSamples();
    // ===== DC OFFSET REMOVAL (after FX, before gain) =====
    if (dcOffsetRemoval.load(std::memory_order_acquire)
        && bufferChannels >= 1)
    {
        double sr = getSampleRate();
        if (sr <= 0) sr = 44100.0;
        float alpha = 1.0f - (2.0f * juce::MathConstants<float>::pi * 5.0f / static_cast<float>(sr));

        // Left channel
        {
            float prevIn = dcPrevInputL;
            float prevOut = dcFilterStateL;
            for (int i = 0; i < buffer.getNumSamples(); ++i)
            {
                float input = buffer.getSample(0, i);
                float output = input - prevIn + alpha * prevOut;
                prevIn = input;
                prevOut = output;
                buffer.setSample(0, i, output);
            }
            dcPrevInputL = prevIn;
            dcFilterStateL = prevOut;
        }

        // Right channel
        if (bufferChannels >= 2)
        {
            float prevIn = dcPrevInputR;
            float prevOut = dcFilterStateR;
            for (int i = 0; i < buffer.getNumSamples(); ++i)
            {
                float input = buffer.getSample(1, i);
                float output = input - prevIn + alpha * prevOut;
                prevIn = input;
                prevOut = output;
                buffer.setSample(1, i, output);
            }
            dcPrevInputR = prevIn;
            dcFilterStateR = prevOut;
        }
    }

    // ===== PHASE INVERT (polarity flip) =====
    if (phaseInverted.load(std::memory_order_relaxed))
    {
        for (int ch = 0; ch < bufferChannels; ++ch)
            juce::FloatVectorOperations::negate(
                buffer.getWritePointer(ch),
                buffer.getReadPointer(ch),
                buffer.getNumSamples());
    }

    // Process program audio before the pre-fader tap. Inactive tracks keep
    // the existing path, including JUCE's cleared-buffer flag.
    if ((balance || hasAssistedStrip()) && bufferChannels > 0)
    {
        auto& strip = balance ? balance->strip : assistedStrip;
        auto& nextTime = balance ? balance->nextTime : assistedNextTime;
        if (std::abs(blockTimeSeconds - nextTime) * processingSampleRate > 1.)
            strip.reset();
        strip.process(buffer.getWritePointer(0), bufferChannels > 1 ? buffer.getWritePointer(1) : nullptr,
                      numSamps, processingSampleRate);
        nextTime = blockTimeSeconds + numSamps / std::max(1., processingSampleRate);
    }

    // ===== POST-FX WIDTH =====
    const bool widthAutoActive = widthAutomation.hasPlaybackData() && shouldApplyAutomation(widthAutomation);
    if (bufferChannels >= 2)
    {
        if (widthAutoActive)
        {
            auto* widthValues = automationGainBuffer.getWritePointer(3);
            widthAutomation.evalBlock(blockTimeSeconds, processingSampleRate, numSamps, widthValues);
            float* left = buffer.getWritePointer(0);
            float* right = buffer.getWritePointer(1);
            for (int i = 0; i < buffer.getNumSamples(); ++i)
            {
                const float widthPercent = backendWidthToPercent(widthValues[i]);
                const float widthFactor = widthPercent / 100.0f;
                const float mid = (left[i] + right[i]) * 0.5f;
                const float side = (left[i] - right[i]) * 0.5f;
                left[i] = mid + side * widthFactor;
                right[i] = mid - side * widthFactor;
            }
        }
        else
        {
            applyStereoWidthToBuffer(buffer, bufferChannels, buffer.getNumSamples(),
                                     stereoWidth.load(std::memory_order_relaxed));
        }
    }

    // Preserve stereo channel identity at the send taps. A silent channel is valid
    // stereo content; mono expansion belongs to the declared source/plugin layout.

    // ===== CAPTURE PRE-FADER BUFFER (for pre-fader sends) =====
    if (capturePreFader)
    {
        int pfSamples = buffer.getNumSamples();
        preFaderBuffer.clear();
        for (int ch = 0; ch < bufferChannels; ++ch)
            preFaderBuffer.copyFrom(ch, 0, buffer, ch, 0, pfSamples);
    }

    // ===== AUTOMATION-AWARE FADER/TAIL APPLICATION =====
    bool volAutoActive = volumeAutomation.hasPlaybackData() && shouldApplyAutomation(volumeAutomation);
    bool panAutoActive = panAutomation.hasPlaybackData() && shouldApplyAutomation(panAutomation);
    bool trimAutoActive = trimVolumeAutomation.hasPlaybackData() && shouldApplyAutomation(trimVolumeAutomation);
    bool muteAutoActive = muteAutomation.hasPlaybackData() && shouldApplyAutomation(muteAutomation);

    if (volAutoActive || panAutoActive)
    {
        float staticVolDB = trackVolumeDB.load(std::memory_order_relaxed);
        float staticPan = trackPan.load(std::memory_order_relaxed);
        auto* volumeValues = automationGainBuffer.getWritePointer(4);
        auto* panValues = automationGainBuffer.getWritePointer(5);
        if (volAutoActive)
            volumeAutomation.evalBlock(blockTimeSeconds, processingSampleRate, numSamps, volumeValues);
        if (panAutoActive)
            panAutomation.evalBlock(blockTimeSeconds, processingSampleRate, numSamps, panValues);

        for (int i = 0; i < numSamps; ++i)
        {
            float volDB = volAutoActive ? volumeValues[i] : staticVolDB;
            float pan   = panAutoActive ? panValues[i]   : staticPan;

            volDB = juce::jlimit(-60.0f, 12.0f, volDB);
            pan   = juce::jlimit(-1.0f, 1.0f, pan);

            float volumeGain = MixerGain::fromDecibels(volDB);
            float lGain = 1.0f;
            float rGain = 1.0f;
            computePanLawGains(
                blockPanLaw,
                pan,
                volumeGain,
                lGain,
                rGain);

            // Apply per-sample gain
            if (bufferChannels >= 1)
                buffer.setSample(0, i, buffer.getSample(0, i) * lGain);
            if (bufferChannels >= 2)
                buffer.setSample(1, i, buffer.getSample(1, i) * rGain);
            for (int ch = 2; ch < bufferChannels; ++ch)
                buffer.setSample(ch, i, buffer.getSample(ch, i) * (ch % 2 == 0 ? lGain : rGain));
        }
    }
    else
    {
        float leftGain  = cachedPanL.load(std::memory_order_relaxed);
        float rightGain = cachedPanR.load(std::memory_order_relaxed);
        if (balance)
            computePanLawGains(blockPanLaw, balance->pan, MixerGain::fromDecibels(balance->db), leftGain, rightGain);

        if (bufferChannels >= 1)
            buffer.applyGain(0, 0, numSamps, leftGain);
        if (bufferChannels >= 2)
            buffer.applyGain(1, 0, numSamps, rightGain);
        for (int ch = 2; ch < bufferChannels; ++ch)
            buffer.applyGain(ch, 0, numSamps, ch % 2 == 0 ? leftGain : rightGain);
    }

    if (trimAutoActive)
    {
        auto* trimValues = automationGainBuffer.getWritePointer(6);
        trimVolumeAutomation.evalBlock(blockTimeSeconds, processingSampleRate, numSamps, trimValues);
        for (int i = 0; i < numSamps; ++i)
        {
            const float trimGain = juce::Decibels::decibelsToGain(juce::jlimit(-60.0f, 12.0f, trimValues[i]));
            for (int channel = 0; channel < bufferChannels; ++channel)
                buffer.setSample(channel, i, buffer.getSample(channel, i) * trimGain);
        }
    }
    else if (const auto trimGain = trackTrimGain.load(std::memory_order_relaxed); trimGain != 1.0f)
        buffer.applyGain(trimGain);

    if (muteAutoActive)
    {
        auto* muteValues = automationGainBuffer.getWritePointer(7);
        muteAutomation.evalBlock(blockTimeSeconds, processingSampleRate, numSamps, muteValues);
        for (int i = 0; i < numSamps; ++i)
        {
            const bool muted = muteValues[i] > 0.5f;
            if (!muted)
                continue;
            for (int ch = 0; ch < bufferChannels; ++ch)
                buffer.setSample(ch, i, 0.0f);
        }
    }

    // ---- REAPER-style peak metering with decimation ----
    // getMagnitude() uses FloatVectorOperations::findMinAndMax (SIMD, no sqrt),
    // which is much cheaper than getRMSLevel() (which computes sqrt per channel).
    // We accumulate the running peak over METER_UPDATE_SAMPLES then commit it
    // to currentRMS. At 32-sample ASIO blocks this fires ~86 times/sec instead
    // of 1378 times/sec — a 16× reduction in per-track metering overhead.
    float peak = 0.0f;
    for (int ch = 0; ch < bufferChannels; ++ch)
        peak = juce::jmax (peak, buffer.getMagnitude (ch, 0, buffer.getNumSamples()));

    if (peak > 1.0f)
        clipLatched.store(true, std::memory_order_relaxed);

    meterPeakAccum   = juce::jmax (meterPeakAccum, peak);
    meterSampleCount += buffer.getNumSamples();
    if (meterSampleCount >= METER_UPDATE_SAMPLES)
    {
        currentRMS.store (meterPeakAccum, std::memory_order_relaxed);
        meterPeakAccum   = 0.0f;
        meterSampleCount = 0;
    }

    return peak;
}

bool TrackProcessor::tryProcessTinyEmptyGraph(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)
{
    // No graph resources are borrowed here. The control-side publication is
    // the linearization point for this scalar eligibility classification.
    if (buffer.getNumSamples() > 16 || buffer.getNumChannels() != 2
        || !hasEmptyRealtimeGraphForAudio.load(std::memory_order_acquire)
        || trackType.load(std::memory_order_acquire) != TrackType::Audio
        || araFXIndexForRealtime.load(std::memory_order_acquire) >= 0
        || getTotalNumInputChannels() != 2 || getTotalNumOutputChannels() != 2
        || hasPublishedPluginAutomationRoutes.load(std::memory_order_acquire)
        || preFXVolumeAutomation.hasPlaybackData() || preFXPanAutomation.hasPlaybackData()
        || preFXWidthAutomation.hasPlaybackData()) return false;

    juce::ScopedNoDenormals noDenormals;
    ++tinyEmptyGraphProcessedBlocks;
    resetEmptyGraphTailState();
    const bool muteCanUnmute = muteAutomation.hasPlaybackData() && shouldApplyAutomation(muteAutomation);
    const bool staticMuted = isMuted.load() && !ignoreStaticMuteDuringProcessing.load(std::memory_order_relaxed) && !muteCanUnmute;
    if (staticMuted)
    {
        buffer.clear(); preFaderBuffer.clear(); currentRMS = 0.0f;
        // Match the general path's MIDI cleanup block: its silent input still
        // advances PDC and strip EQ, but must not reach output gains or meters.
        if (midi.isEmpty()) return true;
    }
    processTrackPDC(buffer);
    const double rate = juce::jmax(1.0, getSampleRate());
    const auto law = panLaw.load(std::memory_order_acquire);
    juce::AudioBuffer<float> stripBuffer(buffer.getArrayOfWritePointers(), 2, buffer.getNumSamples());
    channelStripEQ.processBlock(stripBuffer, midi);
    if (staticMuted)
    {
        buffer.clear(); preFaderBuffer.clear(); currentRMS = 0.0f;
        return true;
    }
    (void) processTrackOutput(buffer, false, blockStartTimeSeconds, rate, law);
    return true;
}

void TrackProcessor::processBlockInternal (juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midiMessages,
                                           const RealtimeGraphSnapshot* workerGraph, bool freezeCapture,
                                           OfflineBalance* balance)
{
    markRealtimeDSPStage("track.enter");
 #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
    const int activeARAFXIndexForBlock =
        workerGraph != nullptr ? -1
            : araFXIndexForRealtime.load(std::memory_order_acquire);
    auto* const activeARAControllerForBlock =
        activeARAFXIndexForBlock >= 0
            ? araController.get()
            : nullptr;
    // Only time the track when ARA diagnostics are enabled and an ARA plugin is active.
    // QueryPerformanceCounter is cheap but not free — at 32-sample blocks this fires
    // 1500×/sec, so we avoid it for non-ARA tracks (e.g. Amplitube, OpenStudio FX).
    const bool isARATrack = kEnableARADebugDiagnostics
                         && activeARAControllerForBlock != nullptr;
    const double trackProcessStartMs = isARATrack ? juce::Time::getMillisecondCounterHiRes() : 0.0;
#endif
    juce::ScopedNoDenormals noDenormals;
    auto totalNumInputChannels  = getTotalNumInputChannels();
    auto totalNumOutputChannels = getTotalNumOutputChannels();
    const auto currentTrackType = workerGraph != nullptr
        ? TrackType::Audio : trackType.load(std::memory_order_acquire);
    // Avoid MSVC's process-wide atomic<shared_ptr> spin lock in the audio
    // callback. Control-side publication retains replaced immutable graphs
    // until this reader epoch has drained.
    const ScopedTrackRealtimeReader graphReadGuard(
        realtimeGraphAudioReaders, workerGraph == nullptr);
    const auto* const graphSnapshot =
        workerGraph != nullptr ? workerGraph
            : realtimeGraphSnapshotForAudio.load(std::memory_order_seq_cst);
    const uint64 graphGeneration =
        graphSnapshot != nullptr ? graphSnapshot->generation : 0;
    const auto* const inputFXSnapshot =
        graphSnapshot != nullptr ? &graphSnapshot->inputFX : nullptr;
    const auto* const trackFXSnapshot =
        graphSnapshot != nullptr ? &graphSnapshot->trackFX : nullptr;
    // This immutable control-side classification already proves that these
    // slots cannot contain CLAP processors or built-in instrument generators.
    // Avoid repeated RTTI walks on every native-only tiny callback/worker job.
    const bool nativeNAMOnly = graphSnapshot && graphSnapshot->containsOnlyNativeNAM;
    if (graphSnapshot && !nativeNAMOnly)
    {
        for (size_t index = 0; index < graphSnapshot->inputFX.size(); ++index)
            flushOpenStudioCLAPParameterEvents(graphSnapshot->inputFX[index].get(), graphSnapshot->inputSafety[index].get());
        for (size_t index = 0; index < graphSnapshot->trackFX.size(); ++index)
            flushOpenStudioCLAPParameterEvents(graphSnapshot->trackFX[index].get(), graphSnapshot->trackSafety[index].get());
        flushOpenStudioCLAPParameterEvents(graphSnapshot->instrument.get(), graphSnapshot->instrumentSafety.get());
    }
    const auto resolveSafety = [&] (bool input, int index) -> ProcessorSafety*
    {
        if (!graphSnapshot) return nullptr;
        if (index < 0) return graphSnapshot->instrumentSafety.get();
        const auto& states = input ? graphSnapshot->inputSafety : graphSnapshot->trackSafety;
        return static_cast<size_t>(index) < states.size() ? states[static_cast<size_t>(index)].get() : nullptr;
    };
    const auto* const inputFXBypassSnapshot =
        graphSnapshot != nullptr ? &graphSnapshot->inputFXBypass : nullptr;
    const auto* const trackFXBypassSnapshot =
        graphSnapshot != nullptr ? &graphSnapshot->trackFXBypass : nullptr;
    const auto* const inputFXPrecisionOverrideSnapshot =
        graphSnapshot != nullptr
            ? &graphSnapshot->inputFXPrecisionOverrides
            : nullptr;
    const auto* const trackFXPrecisionOverrideSnapshot =
        graphSnapshot != nullptr
            ? &graphSnapshot->trackFXPrecisionOverrides
            : nullptr;
    auto* const instrumentSnapshot =
        graphSnapshot != nullptr ? graphSnapshot->instrument.get() : nullptr;
    const bool hasPluginAutomationRoutesForBlock =
        hasPublishedPluginAutomationRoutes.load(
            std::memory_order_acquire);
    const ScopedTrackRealtimeReader auxReadGuard(
        realtimeAuxAudioReaders,
        hasPluginAutomationRoutesForBlock
            || currentTrackType == TrackType::Instrument);
    const auto* const pluginAutomationRoutesForBlock =
        hasPluginAutomationRoutesForBlock
            ? pluginAutomationSnapshotForAudio.load(
                std::memory_order_seq_cst)
            : nullptr;
    const auto* const sidechainSnapshot =
        graphSnapshot != nullptr ? &graphSnapshot->sidechainSources : nullptr;
    const auto* const sendSnapshot =
        graphSnapshot != nullptr ? &graphSnapshot->sends : nullptr;
    const auto* const inputFXBypassDelaySnapshot =
        graphSnapshot != nullptr
            ? &graphSnapshot->inputFXBypassDelay
            : nullptr;
    const auto* const trackFXBypassDelaySnapshot =
        graphSnapshot != nullptr
            ? &graphSnapshot->trackFXBypassDelay
            : nullptr;
    const bool instrumentForceFloat = instrumentForceFloatOverride.load(std::memory_order_acquire);
    const double blockTimeSeconds = this->blockStartTimeSeconds;
    const ScopedPluginAutomationProcessing parameterCaptureContext(blockTimeSeconds, getSampleRate());
    const auto hasEnabledProcessor = [] (
        const ProcessorSnapshot* processors,
        const BypassSnapshot* bypassState) noexcept
    {
        if (processors == nullptr)
            return false;

        for (int index = 0;
             index < static_cast<int>(processors->size());
             ++index)
        {
            if ((*processors)[static_cast<size_t>(index)] == nullptr)
                continue;
            const auto bypassIt = bypassState != nullptr
                ? bypassState->find(index)
                : BypassSnapshot::const_iterator {};
            if (bypassState == nullptr
                || bypassIt == bypassState->end()
                || ! bypassIt->second)
            {
                return true;
            }
        }
        return false;
    };
    const bool hasEnabledRealtimeFX =
        currentTrackType == TrackType::Audio
        && (hasEnabledProcessor(inputFXSnapshot, inputFXBypassSnapshot)
            || hasEnabledProcessor(trackFXSnapshot, trackFXBypassSnapshot));
    bool hasExternalAudioInput = false;
    if (hasEnabledRealtimeFX)
    {
        for (int channel = 0; channel < buffer.getNumChannels(); ++channel)
        {
            const float inputPeak = buffer.getMagnitude(
                channel, 0, buffer.getNumSamples());
            if (std::isfinite(inputPeak) && inputPeak > 0.0f)
            {
                hasExternalAudioInput = true;
                break;
            }
        }
    }

    if (! hasEnabledRealtimeFX)
    {
        resetEmptyGraphTailState();
    }
    else if (hasExternalAudioInput)
    {
        if (! realtimeFXPreviousBlockHadInput)
        {
            realtimeFXTailActivityGeneration.fetch_add(
                1, std::memory_order_acq_rel);
        }
        realtimeFXPreviousBlockHadInput = true;
        realtimeFXTailActive.store(true, std::memory_order_release);
        realtimeFXTailResetPending.store(false, std::memory_order_release);
        const int publishedBudget =
            realtimeFXTailBudgetSamples.load(std::memory_order_acquire);
        realtimeFXTailHardSamplesRemaining = juce::jmax(
            buffer.getNumSamples(),
            publishedBudget);
        realtimeFXTailMinimumSamplesRemaining = juce::jlimit(
            0,
            realtimeFXTailHardSamplesRemaining,
            realtimeFXTailMinimumDrainSamples.load(std::memory_order_acquire));
        realtimeFXTailQuietSamples = 0;
        realtimeFXTailLastPublishedBudgetSamples = publishedBudget;
    }
    else
    {
        realtimeFXPreviousBlockHadInput = false;
    }

    const bool isRealtimeFXTailDrainBlock =
        hasEnabledRealtimeFX
        && ! hasExternalAudioInput
        && realtimeFXTailActive.load(std::memory_order_acquire)
        && ! realtimeFXTailResetPending.load(std::memory_order_acquire);
    const auto finishRealtimeFXTailDrain = [&] (float outputPeak) noexcept
    {
        if (! isRealtimeFXTailDrainBlock)
            return;

        const int blockSamples = juce::jmax(0, buffer.getNumSamples());
        const int publishedBudget =
            realtimeFXTailBudgetSamples.load(std::memory_order_acquire);
        if (publishedBudget > realtimeFXTailLastPublishedBudgetSamples)
        {
            // A built-in processor can publish a longer live/frozen tail after
            // the external input has stopped.  Adopt that increase once; an
            // unchanged fixed plugin report must not refresh the countdown on
            // every timer tick.
            realtimeFXTailHardSamplesRemaining = juce::jmax(
                realtimeFXTailHardSamplesRemaining, publishedBudget);
            realtimeFXTailMinimumSamplesRemaining = juce::jmax(
                realtimeFXTailMinimumSamplesRemaining,
                realtimeFXTailMinimumDrainSamples.load(
                    std::memory_order_acquire));
        }
        realtimeFXTailLastPublishedBudgetSamples = publishedBudget;
        realtimeFXTailHardSamplesRemaining = juce::jmax(
            0, realtimeFXTailHardSamplesRemaining - blockSamples);
        realtimeFXTailMinimumSamplesRemaining = juce::jmax(
            0, realtimeFXTailMinimumSamplesRemaining - blockSamples);

        if (realtimeFXTailMinimumSamplesRemaining <= 0)
        {
            if (std::isfinite(outputPeak)
                && outputPeak < kRealtimeFXTailQuietPeak)
            {
                realtimeFXTailQuietSamples = juce::jmin(
                    std::numeric_limits<int>::max() - blockSamples,
                    realtimeFXTailQuietSamples) + blockSamples;
            }
            else
            {
                realtimeFXTailQuietSamples = 0;
            }
        }

        const int quietWindowSamples = juce::jmax(
            1,
            juce::roundToInt(
                static_cast<double>(realtimeFXTailSampleRateHz.load(
                    std::memory_order_relaxed))
                * kRealtimeFXTailQuietWindowSeconds));
        if (realtimeFXTailHardSamplesRemaining <= 0
            || realtimeFXTailQuietSamples >= quietWindowSamples)
        {
            const auto generation =
                realtimeFXTailActivityGeneration.load(std::memory_order_acquire);
            realtimeFXTailResetGeneration.store(
                generation, std::memory_order_release);
            realtimeFXTailResetPending.store(true, std::memory_order_release);
        }
    };
    bool hasTrackBuiltInInstrument = false;
    // Detect built-in generators without allocating a plugin name on the callback.
    // Their intentional stereo output must survive the mono-source fallback below.
    if (trackFXSnapshot && !nativeNAMOnly)
    {
        for (const auto& plugin : *trackFXSnapshot)
        {
            if (isBuiltInInstrumentProcessor(plugin.get()))
            {
                hasTrackBuiltInInstrument = true;
                break;
            }
        }
    }

    markRealtimeDSPStage("track.classified");
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
    if (activeARAControllerForBlock != nullptr)
        activeARAControllerForBlock->updateTransportDebugState(
            araTransportPlayingDebugState.load(
                std::memory_order_acquire),
            blockTimeSeconds);
#endif

    // Safety: only clear channels that actually exist in the buffer
    int bufferChannels = buffer.getNumChannels();
    for (auto i = totalNumInputChannels; i < juce::jmin(totalNumOutputChannels, bufferChannels); ++i)
        buffer.clear (i, 0, buffer.getNumSamples());

    const bool muteAutomationCanUnmute = muteAutomation.hasPlaybackData() && shouldApplyAutomation(muteAutomation);
    // Static mute may only short-circuit if no mute automation can unmute this block.
    const bool staticMuted = isMuted.load()
        && !ignoreStaticMuteDuringProcessing.load(std::memory_order_relaxed)
        && !muteAutomationCanUnmute;
    if (staticMuted)
    {
        buffer.clear();
        preFaderBuffer.clear();
        currentRMS = 0.0f;
        finishRealtimeFXTailDrain(0.0f);
        // A pending cleanup block still has to reach hosted instruments. Its
        // audio stays silent, and the muted scheduler admits no new notes.
        if (midiMessages.isEmpty()) return;
    }

    processTrackPDC(buffer);

    const auto resolveFXContinuity =
        [&] (juce::AudioProcessor* proc,
             bool isInputFXChain,
             int fxIndex,
             bool bypassed) -> FXContinuityState*
    {
        FXContinuityState* continuity = nullptr;
        if (fxIndex < 0)
        {
            continuity = &instrumentContinuity;
        }
        else if (static_cast<size_t>(fxIndex) < maxRealtimeFXContinuitySlots)
        {
            continuity = isInputFXChain
                ? &inputFXContinuity[static_cast<size_t>(fxIndex)]
                : &trackFXContinuity[static_cast<size_t>(fxIndex)];
        }

        if (continuity == nullptr)
            return nullptr;

        if (continuity->processor != proc)
        {
            *continuity = {};
            continuity->processor = proc;
            continuity->hostBypassWetMix =
                bypassed ? 0.0f : 1.0f;
            continuity->targetBypassed = bypassed;
        }
        else if (continuity->targetBypassed != bypassed)
        {
            // Re-enabling follows a message-thread reset of the frozen
            // processor. Bridge the first fresh block from the last audible
            // endpoint even when the user reverses direction mid-fade.
            if (! bypassed)
                continuity->skippedLastBlock = true;
            continuity->targetBypassed = bypassed;
        }
        continuity->graphGeneration = graphGeneration;
        return continuity;
    };

    const auto scheduleEndpointCorrection =
        [&] (FXContinuityState* continuity)
    {
        if (continuity == nullptr
            || !continuity->valid
            || buffer.getNumSamples() <= 0)
        {
            return;
        }

        const int channels = juce::jmin(2, buffer.getNumChannels());
        for (int channel = 0; channel < channels; ++channel)
        {
            const float correction =
                continuity->lastOutput[static_cast<size_t>(channel)]
                - buffer.getSample(channel, 0);
            continuity->endpointCorrection[
                static_cast<size_t>(channel)] = correction;
            continuity->endpointCorrectionStep[
                static_cast<size_t>(channel)] =
                    correction
                    / static_cast<float>(
                        fxContinuityRampSamples);
        }
        continuity->endpointCorrectionSamplesRemaining =
            fxContinuityRampSamples;
    };

    const auto applyEndpointCorrection =
        [&] (FXContinuityState* continuity)
    {
        if (continuity == nullptr
            || continuity
                    ->endpointCorrectionSamplesRemaining <= 0)
            return;

        const int channels = juce::jmin(
            2, buffer.getNumChannels());
        const int samples = buffer.getNumSamples();
        for (int sample = 0;
             sample < samples
                && continuity
                        ->endpointCorrectionSamplesRemaining > 0;
             ++sample)
        {
            for (int channel = 0;
                 channel < channels;
                 ++channel)
            {
                const auto index =
                    static_cast<size_t>(channel);
                buffer.addSample(
                    channel,
                    sample,
                    continuity->endpointCorrection[index]);
                continuity->endpointCorrection[index] -=
                    continuity->endpointCorrectionStep[index];
            }
            --continuity
                ->endpointCorrectionSamplesRemaining;
        }

        if (continuity
                ->endpointCorrectionSamplesRemaining <= 0)
        {
            continuity->endpointCorrection = {
                0.0f, 0.0f
            };
            continuity->endpointCorrectionStep = {
                0.0f, 0.0f
            };
        }
    };

    const auto rememberOutputEndpoint =
        [&] (FXContinuityState* continuity)
    {
        if (continuity == nullptr || buffer.getNumSamples() <= 0)
            return;

        const int lastSample = buffer.getNumSamples() - 1;
        const int channels = juce::jmin(2, buffer.getNumChannels());
        for (int channel = 0; channel < channels; ++channel)
        {
            continuity->lastOutput[static_cast<size_t>(channel)] =
                buffer.getSample(channel, lastSample);
        }
        continuity->valid = channels > 0;
    };

    // Channel-safe raw FX processing helper. Host-bypass mixing and endpoint
    // bookkeeping are deliberately outside this function so the sidechain and
    // ordinary paths share exactly the same transition behaviour.
    auto safeProcessFX =
        [&] (juce::AudioProcessor* proc,
             bool forceFloat,
             bool isInputFXChain,
             int fxIndex) -> bool
    {
        juce::ScopedTryLock pluginProcessLock(proc->getCallbackLock());
        if (!pluginProcessLock.isLocked())
        {
            pluginBusySkipCount.fetch_add(1, std::memory_order_relaxed);
            return false;
        }

        if (auto* const rack = nativeNAMOnly
                ? static_cast<OpenStudioNAMRack*>(proc)
                : dynamic_cast<OpenStudioNAMRack*>(proc))
        {
            rack->setRoutedInputChannelCount(
                inputChannelCount.load(
                    std::memory_order_acquire));
        }

        // Compute isARAProcessor first so we can gate expensive QPC calls on it.
        // For non-ARA plugins (Amplitube, OpenStudio FX, etc.) all timing overhead is skipped.
        auto* safety = resolveSafety(isInputFXChain, fxIndex);
        if (safety == nullptr) return false;
        int pluginChannels = juce::jmax(proc->getTotalNumInputChannels(),
                                         proc->getTotalNumOutputChannels());
        // A legitimate MIDI-only effect has no audio buses. Preserve its MIDI
        // processing and the host's audio pass-through instead of quarantining it.
        if (pluginChannels == 0 && proc->isMidiEffect()) pluginChannels = bufferChannels;
        if (pluginChannels < 1 || pluginChannels > kMaxFXChannels)
        {
            safety->markFailure(ProcessorSafety::Failure::bufferContract);
            return false;
        }

        safety->refreshRemoteFailure();
        if (safety->failure.load(std::memory_order_acquire) != ProcessorSafety::Failure::none)
            return false;
        applyPluginAutomationForProcessor(
            proc,
            isInputFXChain,
            fxIndex,
            blockTimeSeconds,
            pluginAutomationRoutesForBlock, buffer.getNumSamples());


#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
        const bool isARAProcessor =
            activeARAControllerForBlock != nullptr
            && trackFXSnapshot
            && activeARAFXIndexForBlock
                < static_cast<int>(
                    trackFXSnapshot->size())
            && (*trackFXSnapshot)[
                   static_cast<size_t>(
                       activeARAFXIndexForBlock)]
                   .get() == proc;
        const double envelopeStartMs = isARAProcessor ? juce::Time::getMillisecondCounterHiRes() : 0.0;
#endif
        const bool useDoublePrecision =
            processingPrecisionMode == ProcessingPrecisionMode::Hybrid64
            && !forceFloat
            && proc->supportsDoublePrecisionProcessing();
        const int numSamps = buffer.getNumSamples();
        const int expandedCh = useDoublePrecision
            ? juce::jmin(pluginChannels, fxProcessBufferDouble.getNumChannels())
            : juce::jmin(pluginChannels, fxProcessBuffer.getNumChannels());
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
        double preProcessMs = 0.0;
        double processDurationMs = 0.0;
        auto logARAProcessDuration = [&](double postProcessMs)
        {
            if (!isARAProcessor)
                return;

            const double totalDurationMs = juce::Time::getMillisecondCounterHiRes() - envelopeStartMs;
            if (kEnableARADebugDiagnostics && (processDurationMs > 10.0 || totalDurationMs > 10.0))
            {
                const auto playbackRun = araPlaybackRunCounter.load(std::memory_order_acquire);
                const auto lastSlowRun = araLastSlowLogPlaybackRun.load(std::memory_order_acquire);
                if (lastSlowRun != playbackRun)
                {
                    araLastSlowLogPlaybackRun.store(playbackRun, std::memory_order_release);
                    const auto snapshot =
                        activeARAControllerForBlock
                            ->getDebugSnapshot();
                    logToDisk("ARA session slow-block: trackId=" + araDebugTrackId
                        + " fxIndex=" + juce::String(
                            activeARAFXIndexForBlock)
                        + " plugin=" + proc->getName()
                        + " callback=" + juce::String(static_cast<juce::int64>(currentARAProcessDebugInfo.callbackCounter))
                        + " firstCallbackAfterTransportStart=" + juce::String(currentARAProcessDebugInfo.firstCallbackAfterTransportStart ? "true" : "false")
                        + " trackBufferChannels=" + juce::String(bufferChannels)
                        + " pluginIn=" + juce::String(proc->getTotalNumInputChannels())
                        + " pluginOut=" + juce::String(proc->getTotalNumOutputChannels())
                        + " pluginSr=" + juce::String(proc->getSampleRate())
                        + " pluginBs=" + juce::String(proc->getBlockSize())
                        + " trackSr=" + juce::String(getSampleRate())
                        + " trackBs=" + juce::String(getBlockSize())
                        + " transportPos=" + juce::String(snapshot.transportPositionSeconds, 3)
                        + " editorAnalysis=" + juce::String(snapshot.analysisProgress, 3)
                        + " analysisRequested=" + juce::String(snapshot.analysisRequested ? "true" : "false")
                        + " analysisStarted=" + juce::String(snapshot.analysisStarted ? "true" : "false")
                        + " analysisComplete=" + juce::String(snapshot.analysisComplete ? "true" : "false")
                        + " editorFocusedAtPlayStart=" + juce::String(araEditorFocusedAtPlaybackStart.load(std::memory_order_acquire) ? "true" : "false")
                        + " playbackRegionCount=" + juce::String(snapshot.playbackRegionCount)
                        + " playbackRendererAttached=" + juce::String(snapshot.playbackRendererAttached ? "true" : "false")
                        + " editorRendererAttached=" + juce::String(snapshot.editorRendererAttached ? "true" : "false")
                        + " audioSourceSamplesAccessEnabled=" + juce::String(snapshot.audioSourceSamplesAccessEnabled ? "true" : "false")
                        + " sourceCount=" + juce::String(snapshot.sourceCount)
                        + " lastOperation=" + snapshot.lastOperation
                        + " lastEditType=" + snapshot.lastEditType
                        + " lastClipId=" + snapshot.lastClipId
                        + " pendingEditSinceLastPlay=" + juce::String(snapshot.hasPendingEditSinceLastPlay ? "true" : "false")
                        + " timeSinceLastPlayStartMs=" + juce::String(snapshot.timeSinceLastPlayStartMs, 2));
                }

                logToDisk("ARA FX processBlock slow: " + proc->getName()
                    + " callback=" + juce::String(static_cast<juce::int64>(currentARAProcessDebugInfo.callbackCounter))
                    + " firstCallbackAfterTransportStart=" + juce::String(currentARAProcessDebugInfo.firstCallbackAfterTransportStart ? "true" : "false")
                    + " preMs=" + juce::String(preProcessMs, 2)
                    + " processMs=" + juce::String(processDurationMs, 2)
                    + " postMs=" + juce::String(postProcessMs, 2)
                    + " totalMs=" + juce::String(totalDurationMs, 2)
                    + " callbackAgeMs=" + juce::String(juce::Time::getMillisecondCounterHiRes() - currentARAProcessDebugInfo.callbackStartWallTimeMs, 2)
                    + " samples=" + juce::String(numSamps));
            }
        };

#endif
        if (!useDoublePrecision && pluginChannels == bufferChannels)
        {
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            const double processStartMs = isARAProcessor ? juce::Time::getMillisecondCounterHiRes() : 0.0;
            preProcessMs = isARAProcessor ? (processStartMs - envelopeStartMs) : 0.0;
#endif
            if (!safety->process(*proc, buffer, midiMessages)) return false;
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            processDurationMs = isARAProcessor ? (juce::Time::getMillisecondCounterHiRes() - processStartMs) : 0.0;
#endif
            // Mono plugin on stereo track: duplicate processed output to all channels
            // (matches Reaper behaviour — avoids dry right channel when plugin is mono out)
            int outCh = proc->getTotalNumOutputChannels();
            if (outCh > 0 && outCh < bufferChannels)
            {
                for (int ch = outCh; ch < juce::jmin(2, bufferChannels); ++ch)
                    buffer.copyFrom (ch, 0, buffer, 0, 0, numSamps);
            }
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            logARAProcessDuration(isARAProcessor ? (juce::Time::getMillisecondCounterHiRes() - (processStartMs + processDurationMs)) : 0.0);
#endif
        }
        else
        {
            if (useDoublePrecision)
            {
                for (int ch = 0; ch < expandedCh; ++ch)
                {
                    auto* dest = fxProcessBufferDouble.getWritePointer(ch);
                    if (ch < bufferChannels)
                    {
                        auto* src = buffer.getReadPointer(ch);
                        for (int sample = 0; sample < numSamps; ++sample)
                            dest[sample] = static_cast<double>(src[sample]);
                    }
                    else
                    {
                        juce::FloatVectorOperations::clear(dest, numSamps);
                    }
                }

                double* channelPtrs[kMaxFXChannels];
                for (int ch = 0; ch < expandedCh; ++ch)
                    channelPtrs[ch] = fxProcessBufferDouble.getWritePointer(ch);

                juce::AudioBuffer<double> pluginBuffer(channelPtrs, expandedCh, numSamps);
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
                const double processStartMs = isARAProcessor ? juce::Time::getMillisecondCounterHiRes() : 0.0;
                preProcessMs = isARAProcessor ? (processStartMs - envelopeStartMs) : 0.0;
#endif
                if (!safety->process(*proc, pluginBuffer, midiMessages)) return false;
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
                processDurationMs = isARAProcessor ? (juce::Time::getMillisecondCounterHiRes() - processStartMs) : 0.0;
#endif

                if (expandedCh == 1 && bufferChannels > 1)
                {
                    auto* mono = pluginBuffer.getReadPointer(0);
                    for (int ch = 0; ch < juce::jmin(2, bufferChannels); ++ch)
                    {
                        auto* dest = buffer.getWritePointer(ch);
                        for (int sample = 0; sample < numSamps; ++sample)
                            dest[sample] = static_cast<float>(mono[sample]);
                    }
                }
                else
                {
                    for (int ch = 0; ch < juce::jmin(bufferChannels, proc->getTotalNumOutputChannels()); ++ch)
                    {
                        auto* dest = buffer.getWritePointer(ch);
                        auto* src = pluginBuffer.getReadPointer(ch < expandedCh ? ch : 0);
                        for (int sample = 0; sample < numSamps; ++sample)
                            dest[sample] = static_cast<float>(src[sample]);
                    }
                }
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
                logARAProcessDuration(isARAProcessor ? (juce::Time::getMillisecondCounterHiRes() - (processStartMs + processDurationMs)) : 0.0);
#endif
            }
            else
            {
                // Plugin needs more channels — use pre-allocated expanded buffer
                for (int ch = 0; ch < expandedCh; ++ch)
                {
                    if (expandedCh == 1 && bufferChannels > 1)
                    {
                        auto* dest = fxProcessBuffer.getWritePointer(ch);
                        auto* left = buffer.getReadPointer(0);
                        auto* right = buffer.getReadPointer(1);
                        for (int sample = 0; sample < numSamps; ++sample)
                            dest[sample] = (left[sample] + right[sample]) * 0.5f;
                    }
                    else if (ch < bufferChannels)
                        fxProcessBuffer.copyFrom(ch, 0, buffer, ch, 0, numSamps);
                    else
                        juce::FloatVectorOperations::clear(fxProcessBuffer.getWritePointer(ch), numSamps);
                }

                float* channelPtrs[kMaxFXChannels];
                for (int ch = 0; ch < expandedCh; ++ch)
                    channelPtrs[ch] = fxProcessBuffer.getWritePointer(ch);

                juce::AudioBuffer<float> pluginBuffer(channelPtrs, expandedCh, numSamps);
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
                const double processStartMs = isARAProcessor ? juce::Time::getMillisecondCounterHiRes() : 0.0;
                preProcessMs = isARAProcessor ? (processStartMs - envelopeStartMs) : 0.0;
#endif
                if (!safety->process(*proc, pluginBuffer, midiMessages)) return false;
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
                processDurationMs = isARAProcessor ? (juce::Time::getMillisecondCounterHiRes() - processStartMs) : 0.0;
#endif

                if (expandedCh == 1 && bufferChannels > 1)
                {
                    for (int ch = 0; ch < juce::jmin(2, bufferChannels); ++ch)
                        buffer.copyFrom(ch, 0, pluginBuffer, 0, 0, numSamps);
                }
                else
                {
                    for (int ch = 0; ch < juce::jmin(bufferChannels, proc->getTotalNumOutputChannels()); ++ch)
                        buffer.copyFrom(ch, 0, pluginBuffer, ch < expandedCh ? ch : 0, 0, numSamps);
                }
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
                logARAProcessDuration(isARAProcessor ? (juce::Time::getMillisecondCounterHiRes() - (processStartMs + processDurationMs)) : 0.0);
#endif
            }
        }
        for (const auto metadata : midiMessages)
            markActiveMIDINoteState(metadata.getMessage());
        return true;
    };

    const auto canUseBypassDryBuffer = [&]
    {
        return buffer.getNumChannels()
                    <= fxBypassDryBuffer.getNumChannels()
            && buffer.getNumSamples()
                    <= fxBypassDryBuffer.getNumSamples();
    };

    const auto resolveBypassDelayStorage =
        [&] (bool isInputFXChain,
             int fxIndex) -> FXBypassDelayStorage*
    {
        if (fxIndex < 0
            || static_cast<size_t>(fxIndex)
                    >= maxRealtimeFXContinuitySlots)
            return nullptr;

        const auto* snapshot = isInputFXChain
            ? inputFXBypassDelaySnapshot
            : trackFXBypassDelaySnapshot;
        if (snapshot == nullptr)
            return nullptr;
        return (*snapshot)[static_cast<size_t>(fxIndex)].get();
    };

    const auto prepareLatencyAlignedDry =
        [&] (FXBypassDelayStorage* storage,
             const juce::AudioProcessor& processor,
             bool writeDryOutput,
             bool advanceHistory)
    {
        // Auxiliary pairs bypass a stereo processor. Only its main input path
        // needs latency-aligned dry storage; preserve the remaining pairs.
        const int channels = juce::jmin(buffer.getNumChannels(),
            juce::jmax(2, processor.getMainBusNumOutputChannels()));
        const int samples = buffer.getNumSamples();
        if (writeDryOutput)
            for (int channel = channels; channel < buffer.getNumChannels(); ++channel)
                fxBypassDryBuffer.copyFrom(channel, 0, buffer, channel, 0, samples);
        if (storage == nullptr
            || storage->processor != &processor
            || storage->ring.getNumChannels() < channels
            || storage->ring.getNumSamples() <= 0)
        {
            if (writeDryOutput)
            {
                for (int channel = 0;
                     channel < channels;
                     ++channel)
                {
                    fxBypassDryBuffer.copyFrom(
                        channel,
                        0,
                        buffer,
                        channel,
                        0,
                        samples);
                }
            }
            return false;
        }

        const int capacity =
            storage->ring.getNumSamples();
        const int reportedLatency = juce::jlimit(
            0,
            capacity - 1,
            storage->publishedLatency.load(
                std::memory_order_acquire));
        if (! storage->latencyInitialised)
        {
            storage->currentLatency = reportedLatency;
            storage->targetLatency = reportedLatency;
            storage->latencyRampRemaining = 0;
            storage->latencyRampLength = 0;
            storage->latencyInitialised = true;
        }
        else if (reportedLatency
                    != storage->targetLatency)
        {
            storage->targetLatency = reportedLatency;
            if (writeDryOutput
                && storage->currentLatency
                        != storage->targetLatency)
            {
                storage->latencyRampLength =
                    fxContinuityRampSamples;
                storage->latencyRampRemaining =
                    fxContinuityRampSamples;
            }
            else
            {
                storage->currentLatency =
                    storage->targetLatency;
                storage->latencyRampRemaining = 0;
                storage->latencyRampLength = 0;
            }
        }
        else if (! writeDryOutput
                 && storage->latencyRampRemaining > 0)
        {
            // No dry signal is currently audible, so adopt a latency update
            // immediately while continuing to keep the history ring warm.
            storage->currentLatency =
                storage->targetLatency;
            storage->latencyRampRemaining = 0;
            storage->latencyRampLength = 0;
        }

        if (!writeDryOutput && advanceHistory)
        {
            storage->writePosition = copyBypassHistory(
                storage->ring, buffer, channels, storage->writePosition);
            return true;
        }

        auto writePosition = storage->writePosition;
        if (! advanceHistory)
        {
            writePosition -= samples % capacity;
            if (writePosition < 0)
                writePosition += capacity;
        }
        for (int sample = 0; sample < samples; ++sample)
        {
            if (advanceHistory)
            {
                for (int channel = 0;
                     channel < channels;
                     ++channel)
                {
                    storage->ring.setSample(
                        channel,
                        writePosition,
                        buffer.getSample(channel, sample));
                }
            }

            if (writeDryOutput)
            {
                int currentRead =
                    writePosition
                    - storage->currentLatency;
                if (currentRead < 0)
                    currentRead += capacity;
                int targetRead =
                    writePosition
                    - storage->targetLatency;
                if (targetRead < 0)
                    targetRead += capacity;
                const float latencyMix =
                    storage->latencyRampRemaining > 0
                        && storage->latencyRampLength > 0
                    ? 1.0f
                        - static_cast<float>(
                            storage
                                ->latencyRampRemaining)
                            / static_cast<float>(
                                storage
                                    ->latencyRampLength)
                    : 1.0f;
                for (int channel = 0;
                     channel < channels;
                     ++channel)
                {
                    const float currentDry =
                        storage->ring.getSample(
                            channel, currentRead);
                    const float targetDry =
                        storage->ring.getSample(
                            channel, targetRead);
                    fxBypassDryBuffer.setSample(
                        channel,
                        sample,
                        currentDry
                        + (targetDry - currentDry)
                            * latencyMix);
                }
            }

            ++writePosition;
            if (writePosition >= capacity)
                writePosition = 0;
            if (writeDryOutput
                && storage->latencyRampRemaining > 0)
            {
                --storage->latencyRampRemaining;
                if (storage->latencyRampRemaining == 0)
                {
                    storage->currentLatency =
                        storage->targetLatency;
                    storage->latencyRampLength = 0;
                }
            }
        }
        if (advanceHistory)
            storage->writePosition = writePosition;
        return true;
    };

    const auto applyHostBypassCrossfade =
        [&] (FXContinuityState& continuity,
             bool bypassed)
    {
        const float target = bypassed ? 0.0f : 1.0f;
        const int channels = buffer.getNumChannels();
        const int samples = buffer.getNumSamples();
        auto wetMix = continuity.hostBypassWetMix;
        for (int sample = 0; sample < samples; ++sample)
        {
            wetMix = target < wetMix
                ? juce::jmax(target, wetMix - fxBypassRampStep)
                : juce::jmin(target, wetMix + fxBypassRampStep);
            for (int channel = 0; channel < channels; ++channel)
            {
                const float dry =
                    fxBypassDryBuffer.getSample(channel, sample);
                const float wet = buffer.getSample(channel, sample);
                buffer.setSample(
                    channel,
                    sample,
                    dry + (wet - dry) * wetMix);
            }
        }
        continuity.hostBypassWetMix = wetMix;
    };

    const auto finishFXSlot =
        [&] (FXContinuityState* continuity,
             bool bypassed,
             bool processed,
             bool dryInputCaptured)
    {
        if (continuity == nullptr)
            return;

        if (processed && dryInputCaptured)
            applyHostBypassCrossfade(*continuity, bypassed);
        else if (! processed && bypassed)
        {
            // A busy processor already leaves the dry input in place. Still
            // advance a bypass request so it reaches the zero-CPU steady state.
            continuity->hostBypassWetMix = juce::jmax(
                0.0f,
                continuity->hostBypassWetMix
                    - fxBypassRampStep
                        * static_cast<float>(
                            buffer.getNumSamples()));
        }

        if (processed)
        {
            if (continuity->skippedLastBlock)
                scheduleEndpointCorrection(continuity);
            applyEndpointCorrection(continuity);
            rememberOutputEndpoint(continuity);
            continuity->skippedLastBlock = false;
        }
        else
        {
            if (! continuity->skippedLastBlock)
                scheduleEndpointCorrection(continuity);
            applyEndpointCorrection(continuity);
            rememberOutputEndpoint(continuity);
            continuity->skippedLastBlock = true;
        }
    };

    const auto processFXWithHostBypass =
        [&] (juce::AudioProcessor* proc,
             bool forceFloat,
             bool isInputFXChain,
             int fxIndex,
             bool bypassed)
    {
        auto* continuity = resolveFXContinuity(
            proc, isInputFXChain, fxIndex, bypassed);
        if (continuity == nullptr && bypassed)
            return;

        const bool transitioning =
            continuity != nullptr
            && std::abs(
                continuity->hostBypassWetMix
                - (bypassed ? 0.0f : 1.0f)) > 1.0e-6f;
        auto* bypassDelay = resolveBypassDelayStorage(
            isInputFXChain, fxIndex);
        const bool canWriteDry =
            canUseBypassDryBuffer();
        const bool writeDryOutput =
            canWriteDry
            && fxIndex >= 0
            && (transitioning || bypassed);
        if (fxIndex >= 0)
        {
            prepareLatencyAlignedDry(
                bypassDelay,
                *proc,
                writeDryOutput,
                true);
        }

        if (continuity != nullptr
            && bypassed
            && continuity->hostBypassWetMix <= 0.0f)
        {
            if (writeDryOutput)
            {
                for (int channel = 0;
                     channel < buffer.getNumChannels();
                     ++channel)
                {
                    buffer.copyFrom(
                        channel,
                        0,
                        fxBypassDryBuffer,
                        channel,
                        0,
                        buffer.getNumSamples());
                }
            }
            applyEndpointCorrection(continuity);
            rememberOutputEndpoint(continuity);
            continuity->skippedLastBlock = true;
            return;
        }

        const bool dryInputCaptured =
            transitioning && writeDryOutput;
        if (transitioning && ! dryInputCaptured)
        {
            // The normal realtime layout is bounded by kMaxFXChannels. If a
            // hostile/invalid layout exceeds it, retain memory safety and fall
            // back to the requested hard state instead of allocating here.
            continuity->hostBypassWetMix =
                bypassed ? 0.0f : 1.0f;
            if (bypassed)
            {
                rememberOutputEndpoint(continuity);
                continuity->skippedLastBlock = true;
                return;
            }
        }
        const bool processed = safeProcessFX(
            proc, forceFloat, isInputFXChain, fxIndex);
        bool fallbackDryAvailable = writeDryOutput;
        if (! processed
            && ! fallbackDryAvailable
            && canWriteDry
            && fxIndex >= 0)
        {
            prepareLatencyAlignedDry(
                bypassDelay,
                *proc,
                true,
                false);
            fallbackDryAvailable = true;
        }
        if (! processed && fallbackDryAvailable)
        {
            realtimeFallbackReuseCount.fetch_add(
                1, std::memory_order_relaxed);
            for (int channel = 0;
                 channel < buffer.getNumChannels();
                 ++channel)
            {
                buffer.copyFrom(
                    channel,
                    0,
                    fxBypassDryBuffer,
                    channel,
                    0,
                    buffer.getNumSamples());
            }
        }
        finishFXSlot(
            continuity,
            bypassed,
            processed,
            dryInputCaptured);
    };

    // ===== PRE-FX AUTOMATION =====
    const int numSamps = buffer.getNumSamples();
    const double processingSampleRate = juce::jmax(1.0, getSampleRate());
    const auto blockPanLaw =
        panLaw.load(std::memory_order_acquire);
    const float staticPreFXVolDb = 0.0f;
    const float staticPreFXPan = 0.0f;
    const float staticPreFXWidth = 100.0f;
    const bool preFXVolAutoActive = preFXVolumeAutomation.hasPlaybackData() && shouldApplyAutomation(preFXVolumeAutomation);
    const bool preFXPanAutoActive = preFXPanAutomation.hasPlaybackData() && shouldApplyAutomation(preFXPanAutomation);
    const bool preFXWidthAutoActive = preFXWidthAutomation.hasPlaybackData() && shouldApplyAutomation(preFXWidthAutomation);

    if (preFXVolAutoActive || preFXPanAutoActive)
    {
        auto* preFXVolValues = automationGainBuffer.getWritePointer(0);
        auto* preFXPanValues = automationGainBuffer.getWritePointer(1);
        if (preFXVolAutoActive)
            preFXVolumeAutomation.evalBlock(blockTimeSeconds, processingSampleRate, numSamps, preFXVolValues);
        if (preFXPanAutoActive)
            preFXPanAutomation.evalBlock(blockTimeSeconds, processingSampleRate, numSamps, preFXPanValues);

        for (int i = 0; i < numSamps; ++i)
        {
            float volDb = preFXVolAutoActive ? preFXVolValues[i] : staticPreFXVolDb;
            float pan = preFXPanAutoActive ? preFXPanValues[i] : staticPreFXPan;
            volDb = juce::jlimit(-60.0f, 12.0f, volDb);
            pan = juce::jlimit(-1.0f, 1.0f, pan);

            float leftGain = 1.0f;
            float rightGain = 1.0f;
            computePanLawGains(
                blockPanLaw,
                pan,
                MixerGain::fromDecibels(volDb),
                leftGain,
                rightGain);

            if (bufferChannels >= 1)
                buffer.setSample(0, i, buffer.getSample(0, i) * leftGain);
            if (bufferChannels >= 2)
                buffer.setSample(1, i, buffer.getSample(1, i) * rightGain);
        }
    }

    if (bufferChannels >= 2)
    {
        if (preFXWidthAutoActive)
        {
            auto* preFXWidthValues = automationGainBuffer.getWritePointer(2);
            preFXWidthAutomation.evalBlock(blockTimeSeconds, processingSampleRate, numSamps, preFXWidthValues);
            float* left = buffer.getWritePointer(0);
            float* right = buffer.getWritePointer(1);
            for (int i = 0; i < numSamps; ++i)
            {
                const float widthPercent = backendWidthToPercent(preFXWidthValues[i]);
                const float widthFactor = widthPercent / 100.0f;
                const float mid = (left[i] + right[i]) * 0.5f;
                const float side = (left[i] - right[i]) * 0.5f;
                left[i] = mid + side * widthFactor;
                right[i] = mid - side * widthFactor;
            }
        }
        else
        {
            applyStereoWidthToBuffer(buffer, bufferChannels, numSamps, staticPreFXWidth);
        }
    }

    // Channel strip EQ (processed before plugin FX chains). It stays in the
    // callback so its internal dry/wet ramp can make power changes click-free;
    // the steady disabled path returns immediately.
    juce::AudioBuffer<float> stripBuffer(buffer.getArrayOfWritePointers(), juce::jmin(2, bufferChannels), numSamps);
    channelStripEQ.processBlock(stripBuffer, midiMessages);

    // Process through input FX chain
    if (inputFXSnapshot)
    {
        for (int pluginIndex = 0; pluginIndex < static_cast<int>(inputFXSnapshot->size()); ++pluginIndex)
        {
            const auto& plugin = (*inputFXSnapshot)[pluginIndex];
            const bool bypassed = inputFXBypassSnapshot != nullptr
                               && inputFXBypassSnapshot->count(pluginIndex) > 0
                               && inputFXBypassSnapshot->at(pluginIndex);
            const bool forceFloat = inputFXPrecisionOverrideSnapshot != nullptr
                                 && inputFXPrecisionOverrideSnapshot->count(pluginIndex) > 0
                                 && inputFXPrecisionOverrideSnapshot->at(pluginIndex);
            if (plugin)
                processFXWithHostBypass(
                    plugin.get(),
                    forceFloat,
                    true,
                    pluginIndex,
                    bypassed);
        }
    }

    // Instrument processing lives between input FX and track FX so that
    // instrument output can be post-processed by normal track FX.
    if (currentTrackType == TrackType::Instrument && instrumentSnapshot)
    {
        processFXWithHostBypass(
            instrumentSnapshot,
            instrumentForceFloat,
            false,
            -1,
            false);
    }
    else if (currentTrackType == TrackType::Instrument && !hasTrackBuiltInInstrument)
    {
        renderFallbackInstrument(buffer, midiMessages, numSamps, processingSampleRate);
    }

    // Process through track FX chain (with sidechain support)
    for (int fxIdx = 0; trackFXSnapshot && fxIdx < (int)trackFXSnapshot->size(); ++fxIdx)
    {
        auto* proc = (*trackFXSnapshot)[fxIdx].get();
        if (!proc) continue;
        bool bypassed = false;
        if (trackFXBypassSnapshot != nullptr)
        {
            auto bypassIt = trackFXBypassSnapshot->find(fxIdx);
            if (bypassIt != trackFXBypassSnapshot->end() && bypassIt->second)
                bypassed = true;
        }
        const bool forceFloat = trackFXPrecisionOverrideSnapshot != nullptr
                             && trackFXPrecisionOverrideSnapshot->count(fxIdx) > 0
                             && trackFXPrecisionOverrideSnapshot->at(fxIdx);

        // Auxiliary buses always receive explicit data or silence. Bind by both
        // processor identity and source so a newer FX snapshot cannot consume an
        // old slot's key after reorder/removal/source changes.
        const juce::AudioBuffer<float>* sidechainInputBuffer = nullptr;
        if (sidechainSnapshot != nullptr && sidechainInputs != nullptr)
        {
            const auto source = sidechainSnapshot->find(fxIdx);
            if (source != sidechainSnapshot->end())
                for (const auto& route : *sidechainInputs)
                    if (route.processor.get() == proc && route.sourceTrackId == source->second)
                    {
                        sidechainInputBuffer = route.buffer;
                        break;
                    }
        }
        const bool hasSidechain = proc->getBusCount(true) > 1
            && proc->getBus(true, 1)->isEnabled();

        if (hasSidechain)
        {
            auto* continuity = resolveFXContinuity(
                proc, false, fxIdx, bypassed);
            if (continuity == nullptr && bypassed)
                continue;
            const bool transitioning =
                continuity != nullptr
                && std::abs(
                    continuity->hostBypassWetMix
                    - (bypassed ? 0.0f : 1.0f))
                        > 1.0e-6f;
            const bool canWriteDry =
                canUseBypassDryBuffer();
            auto* bypassDelay =
                resolveBypassDelayStorage(false, fxIdx);
            prepareLatencyAlignedDry(
                bypassDelay,
                *proc,
                canWriteDry
                    && (transitioning || bypassed),
                true);

            if (continuity != nullptr
                && bypassed
                && continuity->hostBypassWetMix <= 0.0f)
            {
                if (canWriteDry)
                {
                    for (int channel = 0;
                         channel < buffer.getNumChannels();
                         ++channel)
                    {
                        buffer.copyFrom(
                            channel,
                            0,
                            fxBypassDryBuffer,
                            channel,
                            0,
                            buffer.getNumSamples());
                    }
                }
                applyEndpointCorrection(continuity);
                rememberOutputEndpoint(continuity);
                continuity->skippedLastBlock = true;
                continue;
            }

            const bool dryInputCaptured =
                transitioning && canWriteDry;
            if (transitioning && ! dryInputCaptured)
            {
                continuity->hostBypassWetMix =
                    bypassed ? 0.0f : 1.0f;
                if (bypassed)
                {
                    rememberOutputEndpoint(continuity);
                    continuity->skippedLastBlock = true;
                    continue;
                }
            }
            juce::ScopedTryLock pluginProcessLock(proc->getCallbackLock());
            if (!pluginProcessLock.isLocked())
            {
                pluginBusySkipCount.fetch_add(1, std::memory_order_relaxed);
                if (canWriteDry
                    && ! (transitioning || bypassed))
                {
                    prepareLatencyAlignedDry(
                        bypassDelay,
                        *proc,
                        true,
                        false);
                }
                if (canWriteDry)
                {
                    realtimeFallbackReuseCount.fetch_add(
                        1, std::memory_order_relaxed);
                    for (int channel = 0;
                         channel < buffer.getNumChannels();
                         ++channel)
                    {
                        buffer.copyFrom(
                            channel,
                            0,
                            fxBypassDryBuffer,
                            channel,
                            0,
                            buffer.getNumSamples());
                    }
                }
                finishFXSlot(
                    continuity,
                    bypassed,
                    false,
                    dryInputCaptured);
                continue;
            }

            // Sidechain path: expand buffer to include sidechain channels after
            // the main stereo channels.  The plugin's second input bus receives
            // the sidechain audio.
            int numSamps2 = buffer.getNumSamples();

            // Determine total channel count: main channels + sidechain channels.
            // Most sidechain buses are stereo (2 channels), but query the plugin
            // to be safe.
            // Input-bus offsets depend on INPUT layout, not output width.
            const int mainCh = proc->getMainBusNumInputChannels();
            const int mainOutputCh = proc->getMainBusNumOutputChannels();
            const int declaredChannels = juce::jmax(proc->getTotalNumInputChannels(),
                                                    proc->getTotalNumOutputChannels());

            // The sidechain bus is the second input bus (index 1).
            int scBusCh = 0;
            if (auto* scBus = proc->getBus(true, 1))
                scBusCh = scBus->getNumberOfChannels();
            if (mainCh < 0 || mainCh > kMaxFXChannels || mainOutputCh <= 0
                || mainOutputCh > kMaxFXChannels || scBusCh <= 0
                || scBusCh > kMaxFXChannels - mainCh
                || declaredChannels > kMaxFXChannels
                || declaredChannels < mainCh + scBusCh)
            {
                if (auto* safety = resolveSafety(false, fxIdx))
                    safety->markFailure(ProcessorSafety::Failure::bufferContract);
                finishFXSlot(continuity, bypassed, false, dryInputCaptured);
                continue;
            }
            auto* automationSafety = resolveSafety(false, fxIdx);
            if (!automationSafety || automationSafety->failure.load(std::memory_order_acquire) != ProcessorSafety::Failure::none)
            { finishFXSlot(continuity, bypassed, false, dryInputCaptured); continue; }
            applyPluginAutomationForProcessor(
                proc,
                false,
                fxIdx,
                blockTimeSeconds,
                pluginAutomationRoutesForBlock, buffer.getNumSamples());

            // Additional enabled auxiliary buses still require real storage,
            // even when this host routes only the first sidechain bus.
            const int totalCh = juce::jmax(bufferChannels, declaredChannels);
            const int sidechainSamples = juce::jmin(
                numSamps2, sidechainInputBuffer != nullptr ? sidechainInputBuffer->getNumSamples() : 0);
            const int sourceKeyChannels = sidechainInputBuffer != nullptr
                ? sidechainInputBuffer->getNumChannels() : 0;
            const auto keySample = [&] (int channel, int sample) noexcept
            {
                if (sourceKeyChannels == 0)
                    return 0.0f;
                if (scBusCh == 1 && sourceKeyChannels > 1)
                    return (sidechainInputBuffer->getSample(0, sample)
                            + sidechainInputBuffer->getSample(1, sample)) * 0.5f;
                return sidechainInputBuffer->getSample(
                    juce::jmin(channel, sourceKeyChannels - 1), sample);
            };
            const bool useDoublePrecision =
                processingPrecisionMode == ProcessingPrecisionMode::Hybrid64
                && !forceFloat
                && proc->supportsDoublePrecisionProcessing();
            int expandedCh = useDoublePrecision
                ? juce::jmin(totalCh, fxProcessBufferDouble.getNumChannels())
                : juce::jmin(totalCh, fxProcessBuffer.getNumChannels());
            auto* safety = resolveSafety(false, fxIdx);
            bool processedSafely = false;

            if (useDoublePrecision)
            {
                for (int ch = 0; ch < expandedCh; ++ch)
                {
                    auto* dest = fxProcessBufferDouble.getWritePointer(ch);
                    juce::FloatVectorOperations::clear(dest, numSamps2);
                    if (ch == 0 && mainCh == 1 && bufferChannels > 1)
                    {
                        auto* left = buffer.getReadPointer(0);
                        auto* right = buffer.getReadPointer(1);
                        for (int sample = 0; sample < numSamps2; ++sample)
                            dest[sample] = static_cast<double>((left[sample] + right[sample]) * 0.5f);
                    }
                    else if (ch < mainCh && ch < bufferChannels)
                    {
                        auto* src = buffer.getReadPointer(ch);
                        for (int sample = 0; sample < numSamps2; ++sample)
                            dest[sample] = static_cast<double>(src[sample]);
                    }
                }

                for (int ch = 0; ch < scBusCh && (mainCh + ch) < expandedCh; ++ch)
                {
                    auto* dest = fxProcessBufferDouble.getWritePointer(mainCh + ch);
                    for (int sample = 0; sample < sidechainSamples; ++sample)
                        dest[sample] = static_cast<double>(keySample(ch, sample));
                }

                double* channelPtrs[kMaxFXChannels];
                for (int ch = 0; ch < expandedCh; ++ch)
                    channelPtrs[ch] = fxProcessBufferDouble.getWritePointer(ch);

                juce::AudioBuffer<double> pluginBuffer(channelPtrs, expandedCh, numSamps2);
                processedSafely = safety != nullptr && safety->process(*proc, pluginBuffer, midiMessages);

                for (int ch = 0; ch < juce::jmin(bufferChannels, juce::jmax(2, mainOutputCh)); ++ch)
                {
                    auto* dest = buffer.getWritePointer(ch);
                    auto* src = pluginBuffer.getReadPointer(juce::jmin(ch, mainOutputCh - 1));
                    for (int sample = 0; sample < numSamps2; ++sample)
                        dest[sample] = static_cast<float>(src[sample]);
                }
            }
            else
            {
                // Copy main audio into pre-allocated buffer
                for (int ch = 0; ch < expandedCh; ++ch)
                {
                    juce::FloatVectorOperations::clear(fxProcessBuffer.getWritePointer(ch), numSamps2);
                    if (ch == 0 && mainCh == 1 && bufferChannels > 1)
                    {
                        fxProcessBuffer.copyFrom(ch, 0, buffer, 0, 0, numSamps2);
                        fxProcessBuffer.addFrom(ch, 0, buffer, 1, 0, numSamps2);
                        fxProcessBuffer.applyGain(ch, 0, numSamps2, .5f);
                    }
                    else if (ch < mainCh && ch < bufferChannels)
                        fxProcessBuffer.copyFrom(ch, 0, buffer, ch, 0, numSamps2);
                }

                // Copy sidechain audio into channels after the main channels
                for (int ch = 0; ch < scBusCh && (mainCh + ch) < expandedCh; ++ch)
                {
                    auto* dest = fxProcessBuffer.getWritePointer(mainCh + ch);
                    for (int sample = 0; sample < sidechainSamples; ++sample)
                        dest[sample] = keySample(ch, sample);
                }

                float* channelPtrs[kMaxFXChannels];
                for (int ch = 0; ch < expandedCh; ++ch)
                    channelPtrs[ch] = fxProcessBuffer.getWritePointer(ch);

                juce::AudioBuffer<float> pluginBuffer(channelPtrs, expandedCh, numSamps2);
                processedSafely = safety != nullptr && safety->process(*proc, pluginBuffer, midiMessages);

                // Copy processed main channels back
                for (int ch = 0; ch < juce::jmin(bufferChannels, juce::jmax(2, mainOutputCh)); ++ch)
                    buffer.copyFrom(ch, 0, pluginBuffer, juce::jmin(ch, mainOutputCh - 1), 0, numSamps2);
            }

            if (!processedSafely && canWriteDry)
            {
                prepareLatencyAlignedDry(bypassDelay, *proc, true, false);
                for (int channel = 0; channel < buffer.getNumChannels(); ++channel)
                    buffer.copyFrom(channel, 0, fxBypassDryBuffer, channel, 0, buffer.getNumSamples());
            }
            finishFXSlot(
                continuity,
                bypassed,
                processedSafely,
                dryInputCaptured);
        }
        else
        {
            // No sidechain — use normal channel-safe processing
            processFXWithHostBypass(
                proc,
                forceFloat,
                false,
                fxIdx,
                bypassed);
        }
    }

#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
    const double trackProcessDurationMs = isARATrack ? (juce::Time::getMillisecondCounterHiRes() - trackProcessStartMs) : 0.0;
    if (kEnableARADebugDiagnostics
        && trackProcessDurationMs > 10.0
        && activeARAControllerForBlock != nullptr)
    {
        logToDisk("ARA track envelope slow: trackId=" + araDebugTrackId
            + " callback=" + juce::String(static_cast<juce::int64>(currentARAProcessDebugInfo.callbackCounter))
            + " firstCallbackAfterTransportStart=" + juce::String(currentARAProcessDebugInfo.firstCallbackAfterTransportStart ? "true" : "false")
            + " totalTrackMs=" + juce::String(trackProcessDurationMs, 2)
            + " blockStartSeconds=" + juce::String(blockTimeSeconds, 3)
            + " numSamples=" + juce::String(buffer.getNumSamples()));
    }

#endif
    // A freeze print ends at the inserts. The replayed signal still goes through
    // this track's output controls and pre/post-fader routing exactly once.
    if (freezeCapture) return;
    if (staticMuted) {
        buffer.clear(); preFaderBuffer.clear(); currentRMS = 0.0f;
        finishRealtimeFXTailDrain(0.0f); return;
    }
    markRealtimeDSPStage("track.strip");
    const float peak = processTrackOutput(buffer, sendSnapshot && !sendSnapshot->empty(),
        blockTimeSeconds, processingSampleRate, blockPanLaw, balance);
    finishRealtimeFXTailDrain(peak);
    markRealtimeDSPStage("track.output");

}

bool TrackProcessor::hasEditor() const
{
    return false;
}

juce::AudioProcessorEditor* TrackProcessor::createEditor()
{
    return nullptr;
}

void TrackProcessor::getStateInformation (juce::MemoryBlock& destData)
{
    juce::ignoreUnused (destData);
}

void TrackProcessor::setStateInformation (const void* data, int sizeInBytes)
{
    juce::ignoreUnused (data, sizeInBytes);
}

void TrackProcessor::setInputChannels(int startChannel, int numChannels)
{
    inputStartChannel.store(startChannel, std::memory_order_release);
    inputChannelCount.store(numChannels, std::memory_order_release);
    juce::Logger::writeToLog("TrackProcessor: Input channels set to " +
                           juce::String(startChannel) + "-" +
                           juce::String(startChannel + numChannels - 1));
}

//==============================================================================
// FX Chain Management (Phase 3)
// Plugins are stored directly in vectors — no AudioProcessorGraph wrapper.
// This gives us full control over the plugin lifecycle and avoids any graph
// interference (bus layout changes, re-preparation, etc.).

bool TrackProcessor::drainPluginParameterEdits(const juce::String& trackId, juce::Array<juce::var>& events, bool finishing)
{
    unsigned timingChanges = 0;
    const auto captureTiming = [&] (juce::AudioProcessor* processor) {
        if (auto it = pluginParameterCaptures.find(processor); it != pluginParameterCaptures.end())
            timingChanges |= it->second->takeTimingChanges();
    };
    const auto drain = [&] (const auto& plugins, bool input) {
        for (size_t index = 0; index < plugins.size(); ++index)
            if (auto it = pluginParameterCaptures.find(plugins[index].get()); it != pluginParameterCaptures.end())
                if (it->second->drain(trackId, input, static_cast<int>(index), events, {}, finishing)) refreshPluginAutomationMetadata(plugins[index].get());
    };
    drain(inputFXPlugins, true);
    drain(trackFXPlugins, false);
    if (auto it = pluginParameterCaptures.find(instrumentPlugin.get()); it != pluginParameterCaptures.end())
        if (it->second->drain(trackId, false, -1, events, {}, finishing)) refreshPluginAutomationMetadata(instrumentPlugin.get());
    for (const auto& processor : inputFXPlugins) captureTiming(processor.get());
    for (const auto& processor : trackFXPlugins) captureTiming(processor.get());
    captureTiming(instrumentPlugin.get());
    if (timingChanges) refreshRealtimeFXTailBudgetOnControlThread();
    return (timingChanges & 1u) != 0;
}

void TrackProcessor::refreshPluginAutomationMetadata(juce::AudioProcessor* processor)
{
    const juce::ScopedLock guard(pluginAutomationRouteLock);
    const auto snapshot = std::atomic_load(&pluginAutomationSnapshot);
    if (!snapshot) return;
    auto next = std::make_shared<PluginAutomationRouteSnapshot>();
    next->reserve(snapshot->size());
    for (const auto& route : *snapshot)
    {
        if (!route || route->targetProcessor != processor || route->builtInParamId.isNotEmpty()) { next->push_back(route); continue; }
        auto updated = clonePluginAutomationRoute(*route);
        if (const auto capture = pluginParameterCaptures.find(processor); capture != pluginParameterCaptures.end())
            updated->editorState = capture->second->stateFor(updated->paramIndex);
        const auto& parameters = processor->getParameters();
        if (juce::isPositiveAndBelow(updated->paramIndex, parameters.size()))
        {
            const auto* parameter = parameters[updated->paramIndex];
            updated->builtInDiscrete = parameter->isDiscrete();
            updated->automation->setInterpolation(parameter->isDiscrete() ? AutomationInterpolation::Discrete : AutomationInterpolation::Linear);
            const auto meaning = pluginParameterMeaning(processor, updated->paramIndex);
            uint64_t generation = 0;
            getOpenStudioCLAPParameterReferenceGeneration(processor, updated->paramIndex, generation);
            if (meaning.isEmpty() || meaning != updated->parameterMeaning || generation != updated->referenceGeneration) updated->automation->setMode(AutomationMode::Off);
            updated->referenceGeneration = generation;
            updated->parameterMeaning = meaning;
        }
        else updated->automation->setMode(AutomationMode::Off);
        updated->lastAppliedValue.store(std::numeric_limits<float>::quiet_NaN());
        next->push_back(std::move(updated));
    }
    publishPluginAutomationRoutes(std::static_pointer_cast<const PluginAutomationRouteSnapshot>(next));
}

void TrackProcessor::discardPluginParameterEdits(juce::AudioProcessor* processor)
{
    if (auto it = pluginParameterCaptures.find(processor); it != pluginParameterCaptures.end())
        it->second->discard();
}

bool TrackProcessor::addInputFX(std::unique_ptr<juce::AudioProcessor> plugin, double callerSampleRate, int callerBlockSize)
{
    if (!plugin)
        return false;

    const juce::ScopedLock processorCallbackGuard(getCallbackLock());

    // Only set stereo layout if the plugin has no channels configured
    // (some plugins start at 0-in/0-out and need explicit bus setup).
    // Don't change plugins that already have a valid default layout
    // (e.g. guitar amp sims like Amplitube default to mono-in/stereo-out;
    // forcing stereo-in makes them apply different L/R processing to the
    // duplicated mono signal, producing a "polyphonic" doubled sound).
    if (plugin->getTotalNumInputChannels() == 0 && plugin->getTotalNumOutputChannels() == 0)
    {
        // A MIDI-only processor can genuinely have no audio buses. Enabling
        // existing buses must not invent buses or change their count.
        auto stereoLayout = plugin->getBusesLayout();
        if (!stereoLayout.inputBuses.isEmpty())
            stereoLayout.inputBuses.set(0, juce::AudioChannelSet::stereo());
        if (!stereoLayout.outputBuses.isEmpty())
            stereoLayout.outputBuses.set(0, juce::AudioChannelSet::stereo());
        if (!stereoLayout.inputBuses.isEmpty() || !stereoLayout.outputBuses.isEmpty())
            plugin->setBusesLayout(stereoLayout);
    }

    // Prefer caller-supplied rate (from AudioEngine), fall back to our own,
    // then to 44100 as last resort. Use the realtime device block size when known.
    double sr = callerSampleRate > 0 ? callerSampleRate : getSampleRate();
    int bs = getSafeHostedPluginBlockSize(callerBlockSize > 0 ? callerBlockSize : getBlockSize(), plugin.get());
    if (sr <= 0) sr = 44100.0;
    if (bs <= 0) bs = kMinimumHostedPluginBlockSize;

    // Prepare while preserving bus layout (see preparePluginPreservingLayout).
    preparePluginPreservingLayout(plugin.get(), sr, bs,
                                  resolvePluginPrecisionMode(processingPrecisionMode, false),
                                  inputChannelCount.load(std::memory_order_acquire));

    juce::Logger::writeToLog("TrackProcessor: Added Input FX plugin (" + plugin->getName() +
                             ") prepared at " + juce::String(sr) + "Hz / " + juce::String(bs) + " samples" +
                             " inCh=" + juce::String(plugin->getTotalNumInputChannels()) +
                             " outCh=" + juce::String(plugin->getTotalNumOutputChannels()));

    inputFXPlugins.push_back(std::shared_ptr<juce::AudioProcessor>(std::move(plugin)));
    pluginParameterCaptures[inputFXPlugins.back().get()] = std::make_unique<PluginParameterCapture>(inputFXPlugins.back(), pluginAutomationClock);
    publishRealtimeStateSnapshots();
    return true;
}

bool TrackProcessor::addTrackFX(std::unique_ptr<juce::AudioProcessor> plugin, double callerSampleRate, int callerBlockSize)
{
    if (!plugin)
        return false;

    const juce::ScopedLock processorCallbackGuard(getCallbackLock());

    // Only set stereo layout if the plugin has no channels configured
    // (same rationale as addInputFX — preserve the plugin's default layout).
    if (plugin->getTotalNumInputChannels() == 0 && plugin->getTotalNumOutputChannels() == 0)
    {
        // A MIDI-only processor can genuinely have no audio buses. Enabling
        // existing buses must not invent buses or change their count.
        auto stereoLayout = plugin->getBusesLayout();
        if (!stereoLayout.inputBuses.isEmpty())
            stereoLayout.inputBuses.set(0, juce::AudioChannelSet::stereo());
        if (!stereoLayout.outputBuses.isEmpty())
            stereoLayout.outputBuses.set(0, juce::AudioChannelSet::stereo());
        if (!stereoLayout.inputBuses.isEmpty() || !stereoLayout.outputBuses.isEmpty())
            plugin->setBusesLayout(stereoLayout);
    }

    // Prefer caller-supplied rate (from AudioEngine), fall back to our own,
    // then to 44100 as last resort. Use the realtime device block size when known.
    double sr = callerSampleRate > 0 ? callerSampleRate : getSampleRate();
    int bs = getSafeHostedPluginBlockSize(callerBlockSize > 0 ? callerBlockSize : getBlockSize(), plugin.get());
    if (sr <= 0) sr = 44100.0;
    if (bs <= 0) bs = kMinimumHostedPluginBlockSize;

    // Prepare while preserving bus layout (see preparePluginPreservingLayout).
    preparePluginPreservingLayout(plugin.get(), sr, bs,
                                  resolvePluginPrecisionMode(processingPrecisionMode, false),
                                  inputChannelCount.load(std::memory_order_acquire));

    juce::Logger::writeToLog("TrackProcessor: Added Track FX plugin (" + plugin->getName() +
                             ") prepared at " + juce::String(sr) + "Hz / " + juce::String(bs) + " samples" +
                             " inCh=" + juce::String(plugin->getTotalNumInputChannels()) +
                             " outCh=" + juce::String(plugin->getTotalNumOutputChannels()));

    trackFXPlugins.push_back(std::shared_ptr<juce::AudioProcessor>(std::move(plugin)));
    pluginParameterCaptures[trackFXPlugins.back().get()] = std::make_unique<PluginParameterCapture>(trackFXPlugins.back(), pluginAutomationClock);
    publishRealtimeStateSnapshots();
    return true;
}

void TrackProcessor::removeInputFX(int index)
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    if (index >= 0 && index < (int)inputFXPlugins.size())
    {
        pluginParameterCaptures.erase(inputFXPlugins[static_cast<size_t>(index)].get());
        inputFXPlugins.erase(inputFXPlugins.begin() + index);
        std::map<int, bool> updatedOverrides;
        std::map<int, bool> updatedBypass;
        for (const auto& [fxIndex, forceFloat] : inputFXForceFloatOverrides)
        {
            if (fxIndex == index)
                continue;
            updatedOverrides[fxIndex > index ? fxIndex - 1 : fxIndex] = forceFloat;
        }
        for (const auto& [fxIndex, bypassed] : inputFXBypassedState)
        {
            if (fxIndex == index)
                continue;
            updatedBypass[fxIndex > index ? fxIndex - 1 : fxIndex] = bypassed;
        }
        inputFXForceFloatOverrides = std::move(updatedOverrides);
        inputFXBypassedState = std::move(updatedBypass);
        remapPluginAutomationRoutesForRemoval(true, index);
        publishRealtimeStateSnapshots();
        juce::Logger::writeToLog("TrackProcessor: Removed Input FX at index " + juce::String(index));
    }
}

void TrackProcessor::removeTrackFX(int index)
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    if (index >= 0 && index < (int)trackFXPlugins.size())
    {
        if (index == araFXIndex)
        {
            // Deactivate the plugin BEFORE ARA shutdown to stop its internal
            // threads from calling readAudioSamples on sources we're about to
            // destroy. Without this, the audio thread or plugin analysis thread
            // accesses freed memory → crash.
            if (auto& plugin = trackFXPlugins[static_cast<size_t>(index)])
                plugin->releaseResources();
            shutdownARA();
        }
        else if (index < araFXIndex)
        {
            --araFXIndex;
            if (araFXIndexForRealtime.load(
                    std::memory_order_acquire) >= 0)
            {
                araFXIndexForRealtime.store(
                    araFXIndex,
                    std::memory_order_release);
            }
        }

        pluginParameterCaptures.erase(trackFXPlugins[static_cast<size_t>(index)].get());
        trackFXPlugins.erase(trackFXPlugins.begin() + index);
        std::map<int, bool> updatedOverrides;
        std::map<int, bool> updatedBypass;
        for (const auto& [fxIndex, forceFloat] : trackFXForceFloatOverrides)
        {
            if (fxIndex == index)
                continue;
            updatedOverrides[fxIndex > index ? fxIndex - 1 : fxIndex] = forceFloat;
        }
        for (const auto& [fxIndex, bypassed] : trackFXBypassedState)
        {
            if (fxIndex == index)
                continue;
            updatedBypass[fxIndex > index ? fxIndex - 1 : fxIndex] = bypassed;
        }
        trackFXForceFloatOverrides = std::move(updatedOverrides);
        trackFXBypassedState = std::move(updatedBypass);
        std::map<int, juce::String> updatedSidechains;
        for (const auto& [fxIndex, source] : sidechainSources)
            if (fxIndex != index)
                updatedSidechains[fxIndex > index ? fxIndex - 1 : fxIndex] = source;
        sidechainSources = std::move(updatedSidechains);
        remapPluginAutomationRoutesForRemoval(false, index);
        publishRealtimeStateSnapshots();
        juce::Logger::writeToLog("TrackProcessor: Removed Track FX at index " + juce::String(index));
    }
}

void TrackProcessor::bypassInputFX(int index, bool bypassed)
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    if (index >= 0 && index < (int)inputFXPlugins.size())
    {
        const bool wasBypassed =
            inputFXBypassedState.count(index) > 0
            && inputFXBypassedState.at(index);
        if (wasBypassed && ! bypassed)
        {
            if (auto& processor =
                    inputFXPlugins[static_cast<size_t>(index)])
            {
                // reset() is intentionally performed on the control thread
                // under the processor lock. The callback uses a try-lock, so
                // an arbitrary hosted plugin can never block the audio thread
                // or resume with a frozen delay/detector endpoint.
                const juce::ScopedLock pluginGuard(
                    processor->getCallbackLock());
                processor->reset();
                const auto graph = std::atomic_load(&realtimeGraphSnapshot);
                if (graph && static_cast<size_t>(index) < graph->inputSafety.size())
                    graph->inputSafety[static_cast<size_t>(index)]->reset();
            }
        }
        if (bypassed)
            inputFXBypassedState[index] = true;
        else
            inputFXBypassedState.erase(index);
    }

    publishRealtimeStateSnapshots();
}

void TrackProcessor::bypassTrackFX(int index, bool bypassed)
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    if (index >= 0 && index < (int)trackFXPlugins.size())
    {
        const bool wasBypassed =
            trackFXBypassedState.count(index) > 0
            && trackFXBypassedState.at(index);
        if (wasBypassed && ! bypassed)
        {
            if (auto& processor =
                    trackFXPlugins[static_cast<size_t>(index)])
            {
                const juce::ScopedLock pluginGuard(
                    processor->getCallbackLock());
                processor->reset();
                const auto graph = std::atomic_load(&realtimeGraphSnapshot);
                if (graph && static_cast<size_t>(index) < graph->trackSafety.size())
                    graph->trackSafety[static_cast<size_t>(index)]->reset();
            }
        }
        if (bypassed)
            trackFXBypassedState[index] = true;
        else
            trackFXBypassedState.erase(index);
    }

    publishRealtimeStateSnapshots();
}

int TrackProcessor::getNumInputFX() const
{
    return (int)inputFXPlugins.size();
}

int TrackProcessor::getNumTrackFX() const
{
    return (int)trackFXPlugins.size();
}

int TrackProcessor::getNumSends() const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    return graph != nullptr ? static_cast<int>(graph->sends.size()) : 0;
}

juce::AudioProcessor* TrackProcessor::getInputFXProcessor(int index)
{
    if (index >= 0 && index < (int)inputFXPlugins.size())
        return inputFXPlugins[index].get();
    return nullptr;
}

const juce::AudioProcessor* TrackProcessor::getInputFXProcessor(int index) const
{
    if (index >= 0 && index < (int)inputFXPlugins.size())
        return inputFXPlugins[index].get();
    return nullptr;
}

juce::AudioProcessor* TrackProcessor::getTrackFXProcessor(int index)
{
    if (index >= 0 && index < (int)trackFXPlugins.size())
        return trackFXPlugins[index].get();
    return nullptr;
}

const juce::AudioProcessor* TrackProcessor::getTrackFXProcessor(int index) const
{
    if (index >= 0 && index < (int)trackFXPlugins.size())
        return trackFXPlugins[index].get();
    return nullptr;
}

std::shared_ptr<juce::AudioProcessor> TrackProcessor::getInputFXProcessorShared(int index) const
{
    if (index >= 0 && index < (int)inputFXPlugins.size())
        return inputFXPlugins[static_cast<size_t>(index)];
    return {};
}

std::shared_ptr<juce::AudioProcessor> TrackProcessor::getTrackFXProcessorShared(int index) const
{
    if (index >= 0 && index < (int)trackFXPlugins.size())
        return trackFXPlugins[static_cast<size_t>(index)];
    return {};
}

std::shared_ptr<const std::vector<std::shared_ptr<juce::AudioProcessor>>> TrackProcessor::getInputFXSnapshot() const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    return graph != nullptr
        ? std::shared_ptr<const ProcessorSnapshot>(graph, &graph->inputFX)
        : std::shared_ptr<const ProcessorSnapshot>();
}

std::shared_ptr<const std::vector<std::shared_ptr<juce::AudioProcessor>>> TrackProcessor::getTrackFXSnapshot() const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    return graph != nullptr
        ? std::shared_ptr<const ProcessorSnapshot>(graph, &graph->trackFX)
        : std::shared_ptr<const ProcessorSnapshot>();
}

std::shared_ptr<const std::map<int, bool>> TrackProcessor::getInputFXBypassSnapshot() const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    return graph != nullptr
        ? std::shared_ptr<const BypassSnapshot>(graph, &graph->inputFXBypass)
        : std::shared_ptr<const BypassSnapshot>();
}

std::shared_ptr<const std::map<int, bool>> TrackProcessor::getTrackFXBypassSnapshot() const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    return graph != nullptr
        ? std::shared_ptr<const BypassSnapshot>(graph, &graph->trackFXBypass)
        : std::shared_ptr<const BypassSnapshot>();
}

std::shared_ptr<const std::map<int, bool>> TrackProcessor::getInputFXPrecisionOverrideSnapshot() const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    return graph != nullptr
        ? std::shared_ptr<const PrecisionOverrideSnapshot>(
              graph, &graph->inputFXPrecisionOverrides)
        : std::shared_ptr<const PrecisionOverrideSnapshot>();
}

std::shared_ptr<const std::map<int, bool>> TrackProcessor::getTrackFXPrecisionOverrideSnapshot() const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    return graph != nullptr
        ? std::shared_ptr<const PrecisionOverrideSnapshot>(
              graph, &graph->trackFXPrecisionOverrides)
        : std::shared_ptr<const PrecisionOverrideSnapshot>();
}

bool TrackProcessor::reorderInputFX(int fromIndex, int toIndex)
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    if (fromIndex < 0 || fromIndex >= (int)inputFXPlugins.size() ||
        toIndex < 0 || toIndex >= (int)inputFXPlugins.size() ||
        fromIndex == toIndex)
        return false;

    auto plugin = std::move(inputFXPlugins[fromIndex]);
    inputFXPlugins.erase(inputFXPlugins.begin() + fromIndex);
    inputFXPlugins.insert(inputFXPlugins.begin() + toIndex, std::move(plugin));
    std::map<int, bool> updatedOverrides;
    std::map<int, bool> updatedBypass;
    for (const auto& [fxIndex, forceFloat] : inputFXForceFloatOverrides)
    {
        int newIndex = fxIndex;
        if (fxIndex == fromIndex)
            newIndex = toIndex;
        else if (fromIndex < toIndex && fxIndex > fromIndex && fxIndex <= toIndex)
            newIndex = fxIndex - 1;
        else if (fromIndex > toIndex && fxIndex >= toIndex && fxIndex < fromIndex)
            newIndex = fxIndex + 1;
        updatedOverrides[newIndex] = forceFloat;
    }
    for (const auto& [fxIndex, bypassed] : inputFXBypassedState)
    {
        int newIndex = fxIndex;
        if (fxIndex == fromIndex)
            newIndex = toIndex;
        else if (fromIndex < toIndex && fxIndex > fromIndex && fxIndex <= toIndex)
            newIndex = fxIndex - 1;
        else if (fromIndex > toIndex && fxIndex >= toIndex && fxIndex < fromIndex)
            newIndex = fxIndex + 1;
        updatedBypass[newIndex] = bypassed;
    }
    inputFXForceFloatOverrides = std::move(updatedOverrides);
    inputFXBypassedState = std::move(updatedBypass);
    remapPluginAutomationRoutesForReorder(true, fromIndex, toIndex);
    publishRealtimeStateSnapshots();

    juce::Logger::writeToLog("TrackProcessor: Reordered input FX from " +
                           juce::String(fromIndex) + " to " + juce::String(toIndex));
    return true;
}

bool TrackProcessor::reorderTrackFX(int fromIndex, int toIndex)
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    if (fromIndex < 0 || fromIndex >= (int)trackFXPlugins.size() ||
        toIndex < 0 || toIndex >= (int)trackFXPlugins.size() ||
        fromIndex == toIndex)
        return false;

    auto plugin = std::move(trackFXPlugins[fromIndex]);
    trackFXPlugins.erase(trackFXPlugins.begin() + fromIndex);
    trackFXPlugins.insert(trackFXPlugins.begin() + toIndex, std::move(plugin));
    std::map<int, bool> updatedOverrides;
    std::map<int, bool> updatedBypass;
    for (const auto& [fxIndex, forceFloat] : trackFXForceFloatOverrides)
    {
        int newIndex = fxIndex;
        if (fxIndex == fromIndex)
            newIndex = toIndex;
        else if (fromIndex < toIndex && fxIndex > fromIndex && fxIndex <= toIndex)
            newIndex = fxIndex - 1;
        else if (fromIndex > toIndex && fxIndex >= toIndex && fxIndex < fromIndex)
            newIndex = fxIndex + 1;
        updatedOverrides[newIndex] = forceFloat;
    }
    for (const auto& [fxIndex, bypassed] : trackFXBypassedState)
    {
        int newIndex = fxIndex;
        if (fxIndex == fromIndex)
            newIndex = toIndex;
        else if (fromIndex < toIndex && fxIndex > fromIndex && fxIndex <= toIndex)
            newIndex = fxIndex - 1;
        else if (fromIndex > toIndex && fxIndex >= toIndex && fxIndex < fromIndex)
            newIndex = fxIndex + 1;
        updatedBypass[newIndex] = bypassed;
    }
    trackFXForceFloatOverrides = std::move(updatedOverrides);
    trackFXBypassedState = std::move(updatedBypass);
    std::map<int, juce::String> updatedSidechains;
    for (const auto& [fxIndex, source] : sidechainSources)
    {
        int next = fxIndex;
        if (fxIndex == fromIndex) next = toIndex;
        else if (fromIndex < toIndex && fxIndex > fromIndex && fxIndex <= toIndex) --next;
        else if (fromIndex > toIndex && fxIndex >= toIndex && fxIndex < fromIndex) ++next;
        updatedSidechains[next] = source;
    }
    sidechainSources = std::move(updatedSidechains);
    remapPluginAutomationRoutesForReorder(false, fromIndex, toIndex);
    if (araFXIndex == fromIndex)
        araFXIndex = toIndex;
    else if (fromIndex < toIndex && araFXIndex > fromIndex && araFXIndex <= toIndex)
        --araFXIndex;
    else if (fromIndex > toIndex && araFXIndex >= toIndex && araFXIndex < fromIndex)
        ++araFXIndex;
    if (araFXIndexForRealtime.load(
            std::memory_order_acquire) >= 0)
    {
        araFXIndexForRealtime.store(
            araFXIndex,
            std::memory_order_release);
    }
    publishRealtimeStateSnapshots();

    juce::Logger::writeToLog("TrackProcessor: Reordered track FX from " +
                           juce::String(fromIndex) + " to " + juce::String(toIndex));
    return true;
}

//==============================================================================
// Sidechain Routing (Phase 4.4)

void TrackProcessor::setSidechainSource(int pluginIndex, const juce::String& sourceTrackId)
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    if (pluginIndex < 0 || pluginIndex >= static_cast<int>(trackFXPlugins.size())) return;
    if (sourceTrackId.isEmpty()) sidechainSources.erase(pluginIndex);
    else sidechainSources[pluginIndex] = sourceTrackId;
    publishRealtimeStateSnapshots();
    juce::Logger::writeToLog("TrackProcessor: Set sidechain source for FX[" +
                             juce::String(pluginIndex) + "] = " + sourceTrackId);
}

void TrackProcessor::clearSidechainSource(int pluginIndex)
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    sidechainSources.erase(pluginIndex);
    publishRealtimeStateSnapshots();
    juce::Logger::writeToLog("TrackProcessor: Cleared sidechain source for FX[" +
                             juce::String(pluginIndex) + "]");
}

juce::String TrackProcessor::getSidechainSource(int pluginIndex) const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    if (graph != nullptr)
    {
        const auto it = graph->sidechainSources.find(pluginIndex);
        if (it != graph->sidechainSources.end())
            return it->second;
    }
    return {};
}

void TrackProcessor::setSidechainBuffers(const SidechainRoutes* buffers) noexcept
{
    sidechainInputs = buffers;
}

TrackProcessor::SidechainRoutes TrackProcessor::getSidechainRouteSnapshot() const
{
    const auto graph = std::atomic_load_explicit(&realtimeGraphSnapshot, std::memory_order_acquire);
    SidechainRoutes routes;
    if (graph == nullptr) return routes;
    routes.reserve(graph->sidechainSources.size());
    for (const auto& [index, source] : graph->sidechainSources)
        if (index >= 0 && index < static_cast<int>(graph->trackFX.size()) && source.isNotEmpty())
            routes.push_back({graph->trackFX[static_cast<size_t>(index)], source, nullptr});
    return routes;
}

bool TrackProcessor::hasAnySidechainSources() const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    return graph != nullptr && !graph->sidechainSources.empty();
}

//==============================================================================
// Send Management (Phase 4 / Phase 11)

bool TrackProcessor::replaceSends(const SendSnapshot& replacement)
{
    juce::StringArray destinations;
    for (const auto& send : replacement)
    {
        if (send.destTrackId.isEmpty() || destinations.contains(send.destTrackId)
            || !std::isfinite(send.level) || send.level < 0.0f || send.level > 1.0f
            || !std::isfinite(send.pan) || send.pan < -1.0f || send.pan > 1.0f
            || !std::isfinite(send.trimDB) || send.trimDB < -60.0f || send.trimDB > 12.0f
            || send.sourceChannel < 0 || send.sourceChannel > 62 || send.sourceChannel % 2 != 0)
            return false;
        destinations.add(send.destTrackId);
    }
    // The control thread publishes the complete configuration once. A callback
    // can observe the previous or replacement routes, never default new sends.
    sends = replacement;
    publishRealtimeStateSnapshots();
    return true;
}

int TrackProcessor::addSend(const juce::String& destTrackId)
{
    SendConfig cfg;
    cfg.destTrackId = destTrackId;
    cfg.level = 0.5f;
    cfg.pan = 0.0f;
    cfg.enabled = true;
    cfg.preFader = false;
    sends.push_back(cfg);
    publishRealtimeStateSnapshots();
    juce::Logger::writeToLog("TrackProcessor: Added send to " + destTrackId + " (index " + juce::String(sends.size() - 1) + ")");
    return static_cast<int>(sends.size()) - 1;
}

bool TrackProcessor::setSendTrim(const juce::String& destination, float db)
{
    if (!std::isfinite(db)) return false;
    for (auto& send : sends) if (send.destTrackId == destination && send.automation) {
        send.trimDB = juce::jlimit(-60.0f, 12.0f, db);
        send.automation->trimDB.store(send.trimDB);
        if (send.automation->trim.hasWrittenValue()) send.automation->trim.setWrittenValue(send.trimDB);
        send.automation->trim.setDefaultValue(send.trimDB);
        return true;
    }
    return false;
}

void TrackProcessor::removeSend(int sendIndex)
{
    if (sendIndex >= 0 && sendIndex < (int)sends.size())
    {
        sends.erase(sends.begin() + sendIndex);
        publishRealtimeStateSnapshots();
        juce::Logger::writeToLog("TrackProcessor: Removed send at index " + juce::String(sendIndex));
    }
}

void TrackProcessor::setSendLevel(int sendIndex, float level)
{
    if (sendIndex >= 0 && sendIndex < (int)sends.size())
    {
        sends[sendIndex].level = juce::jlimit(0.0f, 1.0f, level);
        if (const auto& state=sends[sendIndex].automation; state && state->level.hasWrittenValue()) state->level.setWrittenValue(sends[sendIndex].level);
        publishRealtimeStateSnapshots();
    }
}

void TrackProcessor::setSendPan(int sendIndex, float pan)
{
    if (sendIndex >= 0 && sendIndex < (int)sends.size())
    {
        sends[sendIndex].pan = juce::jlimit(-1.0f, 1.0f, pan);
        if (const auto& state=sends[sendIndex].automation; state && state->pan.hasWrittenValue()) state->pan.setWrittenValue((sends[sendIndex].pan+1.0f)*0.5f);
        publishRealtimeStateSnapshots();
    }
}

void TrackProcessor::setSendEnabled(int sendIndex, bool enabled)
{
    if (sendIndex >= 0 && sendIndex < (int)sends.size())
    {
        sends[sendIndex].enabled = enabled;
        if (const auto& state=sends[sendIndex].automation; state && state->mute.hasWrittenValue()) state->mute.setWrittenValue(enabled ? 0.0f : 1.0f);
        publishRealtimeStateSnapshots();
    }
}

void TrackProcessor::setSendPreFader(int sendIndex, bool preFader)
{
    if (sendIndex >= 0 && sendIndex < (int)sends.size())
    {
        sends[sendIndex].preFader = preFader;
        publishRealtimeStateSnapshots();
    }
}

bool TrackProcessor::setSendSourceChannel(int sendIndex, int sourceChannel)
{
    if (sendIndex < 0 || sendIndex >= static_cast<int>(sends.size())
        || sourceChannel < 0 || sourceChannel > maxProcessingChannels - 2 || sourceChannel % 2 != 0)
        return false;
    sends[static_cast<size_t>(sendIndex)].sourceChannel = sourceChannel;
    publishRealtimeStateSnapshots();
    return true;
}

int TrackProcessor::getSendSourceChannel(int sendIndex) const
{
    const auto graph = std::atomic_load_explicit(&realtimeGraphSnapshot, std::memory_order_acquire);
    return graph != nullptr && sendIndex >= 0 && sendIndex < static_cast<int>(graph->sends.size())
        ? graph->sends[static_cast<size_t>(sendIndex)].sourceChannel : 0;
}

void TrackProcessor::mixSendPair(const juce::AudioBuffer<float>& source,
                                juce::AudioBuffer<float>& destination,
                                int sourceChannel, int samples, float leftGain,
                                float rightGain, float monoGain) noexcept
{
    samples = juce::jmin(samples, source.getNumSamples(), destination.getNumSamples());
    if (samples <= 0 || sourceChannel < 0 || sourceChannel >= source.getNumChannels()
        || destination.getNumChannels() < 1)
        return;
    if (sourceChannel + 1 < source.getNumChannels() && destination.getNumChannels() >= 2)
    {
        destination.addFrom(0, 0, source, sourceChannel, 0, samples, leftGain);
        destination.addFrom(1, 0, source, sourceChannel + 1, 0, samples, rightGain);
    }
    else if (sourceChannel == 0)
        destination.addFrom(0, 0, source, 0, 0, samples, monoGain);
}

juce::String TrackProcessor::getSendDestination(int sendIndex) const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    if (graph != nullptr
        && sendIndex >= 0
        && sendIndex < static_cast<int>(graph->sends.size()))
    {
        return graph->sends[static_cast<size_t>(sendIndex)].destTrackId;
    }
    return {};
}

float TrackProcessor::getSendLevel(int sendIndex) const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    if (graph != nullptr
        && sendIndex >= 0
        && sendIndex < static_cast<int>(graph->sends.size()))
    {
        return graph->sends[static_cast<size_t>(sendIndex)].level;
    }
    return 0.0f;
}

float TrackProcessor::getSendTrim(int sendIndex) const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    if (graph != nullptr && sendIndex >= 0
        && sendIndex < static_cast<int>(graph->sends.size()))
    {
        const auto& send = graph->sends[static_cast<size_t>(sendIndex)];
        return send.automation ? send.automation->trimDB.load(std::memory_order_relaxed) : send.trimDB;
    }
    return 0.0f;
}

float TrackProcessor::getSendPan(int sendIndex) const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    if (graph != nullptr
        && sendIndex >= 0
        && sendIndex < static_cast<int>(graph->sends.size()))
    {
        return graph->sends[static_cast<size_t>(sendIndex)].pan;
    }
    return 0.0f;
}

bool TrackProcessor::getSendEnabled(int sendIndex) const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    if (graph != nullptr
        && sendIndex >= 0
        && sendIndex < static_cast<int>(graph->sends.size()))
    {
        return graph->sends[static_cast<size_t>(sendIndex)].enabled;
    }
    return false;
}

bool TrackProcessor::getSendPreFader(int sendIndex) const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    if (graph != nullptr
        && sendIndex >= 0
        && sendIndex < static_cast<int>(graph->sends.size()))
    {
        return graph->sends[static_cast<size_t>(sendIndex)].preFader;
    }
    return false;
}

void TrackProcessor::fillSendBuffer(int sendIndex, const juce::AudioBuffer<float>& preFaderBuf,
                                    const juce::AudioBuffer<float>& postFaderBuf,
                                    juce::AudioBuffer<float>& destBuffer, int numSamples) const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    if (graph == nullptr
        || sendIndex < 0
        || sendIndex >= static_cast<int>(graph->sends.size()))
    {
        return;
    }
    const auto& send = graph->sends[static_cast<size_t>(sendIndex)];
    const auto& srcBuf = send.preFader ? preFaderBuf : postFaderBuf;

    // Apply send level, pan, and optional phase invert, mix into dest
    const float level = send.level;
    const float phaseMultiplier = send.phaseInvert ? -1.0f : 1.0f;
    const float pi = juce::MathConstants<float>::pi;
    float panAngle = (send.pan + 1.0f) * pi / 4.0f;
    float leftGain = std::cos(panAngle) * level * phaseMultiplier;
    float rightGain = std::sin(panAngle) * level * phaseMultiplier;

    RealtimeSendInfo info;
    info.level = send.level; info.pan = send.pan; info.enabled = send.enabled;
    info.phaseInvert = send.phaseInvert; info.sourceChannel = send.sourceChannel;
    info.leftGain = leftGain; info.rightGain = rightGain; info.automation = send.automation;
    mixAutomatedSend(info, srcBuf, destBuffer, numSamples, blockStartTimeSeconds,
        getSampleRate() > 0 ? getSampleRate() : 44100.0);
}

//==============================================================================
// MIDI & Instrument (Phase 2)

void TrackProcessor::setInstrument(std::unique_ptr<juce::AudioPluginInstance> plugin,
                                   double callerSampleRate, int callerBlockSize)
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    if (plugin)
    {
        double sr = callerSampleRate > 0 ? callerSampleRate : getSampleRate();
        int bs = getSafeHostedPluginBlockSize(callerBlockSize > 0 ? callerBlockSize : getBlockSize());
        if (sr <= 0) sr = 44100.0;
        if (bs <= 0) bs = kMinimumHostedPluginBlockSize;

        preparePluginPreservingLayout(plugin.get(), sr, bs,
                                      resolvePluginPrecisionMode(processingPrecisionMode,
                                                                 instrumentForceFloatOverride.load(std::memory_order_acquire)));
        fallbackInstrumentResetRequested.store(true, std::memory_order_release);
        pluginParameterCaptures.erase(instrumentPlugin.get());
        remapPluginAutomationRoutesForRemoval(false, -1);
        instrumentPlugin = std::shared_ptr<juce::AudioPluginInstance>(std::move(plugin));
        pluginParameterCaptures[instrumentPlugin.get()] = std::make_unique<PluginParameterCapture>(instrumentPlugin, pluginAutomationClock);
        publishRealtimeStateSnapshots();
        juce::Logger::writeToLog("TrackProcessor: Instrument plugin loaded");
    }
}

void TrackProcessor::clearInstrument()
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    queueAllNotesOff();
    fallbackInstrumentResetRequested.store(true, std::memory_order_release);
    pluginParameterCaptures.erase(instrumentPlugin.get());
    remapPluginAutomationRoutesForRemoval(false, -1);
    instrumentPlugin.reset();
    instrumentForceFloatOverride.store(false, std::memory_order_release);
    publishRealtimeStateSnapshots();
    juce::Logger::writeToLog("TrackProcessor: Instrument plugin removed");
}

bool TrackProcessor::isUsingFallbackInstrument() const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    return trackType.load(std::memory_order_acquire) == TrackType::Instrument
        && (graph == nullptr || graph->instrument == nullptr);
}

void TrackProcessor::publishFallbackSamplerSample(
    std::shared_ptr<const FallbackSamplerSample> sample)
{
    const juce::ScopedLock publicationGuard(
        realtimeAuxPublicationLock);
    reclaimRetiredRealtimeAuxOwners();
    const auto previous = std::atomic_load_explicit(
        &fallbackSamplerSample,
        std::memory_order_acquire);
    {
        const juce::ScopedLock retirementGuard(
            realtimeAuxRetirementLock);
        if (previous != nullptr
            && previous.get() != sample.get())
        {
            retiredRealtimeAuxOwners.push_back(
                std::static_pointer_cast<const void>(
                    previous));
        }
        std::atomic_store_explicit(
            &fallbackSamplerSample,
            sample,
            std::memory_order_release);
        fallbackSamplerSampleForAudio.store(
            sample.get(),
            std::memory_order_seq_cst);
    }
}

bool TrackProcessor::loadFallbackSamplerSample(const juce::String& filePath, int rootNote)
{
    const juce::File sampleFile(filePath);
    if (!sampleFile.existsAsFile())
        return false;

    if (sampleFile.getFileExtension().toLowerCase() == ".sf2")
    {
        juce::MemoryBlock soundFontData;
        if (!sampleFile.loadFileAsData(soundFontData) || soundFontData.getSize() < 12)
            return false;

        const auto* bytes = static_cast<const juce::uint8*>(soundFontData.getData());
        const size_t byteCount = soundFontData.getSize();

        auto matchesFourCC = [] (const juce::uint8* ptr, const char* text)
        {
            return ptr[0] == static_cast<juce::uint8>(text[0])
                && ptr[1] == static_cast<juce::uint8>(text[1])
                && ptr[2] == static_cast<juce::uint8>(text[2])
                && ptr[3] == static_cast<juce::uint8>(text[3]);
        };

        auto readI16 = [] (const juce::uint8* ptr) -> int
        {
            const int raw = static_cast<int>(ptr[0]) | (static_cast<int>(ptr[1]) << 8);
            return raw >= 32768 ? raw - 65536 : raw;
        };

        auto readU32 = [] (const juce::uint8* ptr) -> juce::uint32
        {
            return static_cast<juce::uint32>(ptr[0])
                | (static_cast<juce::uint32>(ptr[1]) << 8)
                | (static_cast<juce::uint32>(ptr[2]) << 16)
                | (static_cast<juce::uint32>(ptr[3]) << 24);
        };

        struct SoundFontSampleHeader
        {
            juce::uint32 start = 0;
            juce::uint32 end = 0;
            juce::uint32 sampleRate = 44100;
            int originalPitch = 60;
        };

        const juce::uint8* smplChunk = nullptr;
        size_t smplChunkBytes = 0;
        std::vector<SoundFontSampleHeader> sampleHeaders;

        auto scanListChunks = [&] (const juce::uint8* listBytes, size_t listBytesCount)
        {
            for (size_t offset = 0; offset + 8 <= listBytesCount;)
            {
                const auto* chunk = listBytes + offset;
                const auto chunkSize = static_cast<size_t>(readU32(chunk + 4));
                const size_t chunkDataOffset = offset + 8;
                if (chunkDataOffset > listBytesCount || chunkSize > listBytesCount - chunkDataOffset)
                    break;

                const auto* chunkData = listBytes + chunkDataOffset;
                if (matchesFourCC(chunk, "smpl"))
                {
                    smplChunk = chunkData;
                    smplChunkBytes = chunkSize;
                }
                else if (matchesFourCC(chunk, "shdr"))
                {
                    constexpr size_t headerBytes = 46;
                    for (size_t headerOffset = 0; headerOffset + headerBytes <= chunkSize; headerOffset += headerBytes)
                    {
                        const auto* header = chunkData + headerOffset;
                        const auto start = readU32(header + 20);
                        const auto end = readU32(header + 24);
                        const auto sampleRate = readU32(header + 32);
                        const int originalPitch = static_cast<int>(header[40]);

                        if (end > start)
                        {
                            sampleHeaders.push_back({
                                start,
                                end,
                                sampleRate > 0 ? sampleRate : static_cast<juce::uint32>(44100),
                                juce::jlimit(0, 127, originalPitch),
                            });
                        }
                    }
                }

                offset = chunkDataOffset + chunkSize + (chunkSize & 1u);
            }
        };

        if (!matchesFourCC(bytes, "RIFF") || !matchesFourCC(bytes + 8, "sfbk"))
            return false;

        for (size_t offset = 12; offset + 12 <= byteCount;)
        {
            const auto* chunk = bytes + offset;
            const auto chunkSize = static_cast<size_t>(readU32(chunk + 4));
            const size_t chunkDataOffset = offset + 8;
            if (chunkDataOffset > byteCount || chunkSize > byteCount - chunkDataOffset)
                break;

            const auto* chunkData = bytes + chunkDataOffset;
            if (matchesFourCC(chunk, "LIST") && chunkSize >= 4)
                scanListChunks(chunkData + 4, chunkSize - 4);

            offset = chunkDataOffset + chunkSize + (chunkSize & 1u);
        }

        const auto smplSampleCount = smplChunkBytes / 2;
        const SoundFontSampleHeader* selectedHeader = nullptr;
        for (const auto& header : sampleHeaders)
        {
            if (header.end > header.start + 8 && header.end <= smplSampleCount)
            {
                selectedHeader = &header;
                break;
            }
        }

        if (smplChunk == nullptr || selectedHeader == nullptr)
            return false;

        const double sourceSampleRate = selectedHeader->sampleRate > 0
            ? static_cast<double>(selectedHeader->sampleRate)
            : 44100.0;
        const auto availableSamples = static_cast<size_t>(selectedHeader->end - selectedHeader->start);
        const auto maxSamples = static_cast<size_t>(juce::jmax(1.0, sourceSampleRate) * 60.0);
        const int samplesToRead = static_cast<int>(
            std::max<size_t>(1, std::min(availableSamples, maxSamples)));

        auto sample = std::make_shared<FallbackSamplerSample>();
        sample->samples.setSize(1, samplesToRead);
        sample->samples.clear();
        sample->sourceSampleRate = sourceSampleRate;
        sample->rootNote = juce::jlimit(0, 127, rootNote >= 0 ? rootNote : selectedHeader->originalPitch);
        sample->filePath = sampleFile.getFullPathName();

        const auto startSample = static_cast<size_t>(selectedHeader->start);
        for (int sampleIndex = 0; sampleIndex < samplesToRead; ++sampleIndex)
        {
            const auto sourceOffset = (startSample + static_cast<size_t>(sampleIndex)) * 2;
            sample->samples.setSample(0, sampleIndex,
                                      static_cast<float>(readI16(smplChunk + sourceOffset)) / 32768.0f);
        }

        const juce::ScopedLock processorCallbackGuard(getCallbackLock());
        publishFallbackSamplerSample(
            std::static_pointer_cast<const FallbackSamplerSample>(
                sample));
        clearFallbackInstrumentState();
        fallbackInstrumentResetRequested.store(true, std::memory_order_release);
        juce::Logger::writeToLog("TrackProcessor: Loaded fallback SoundFont sample "
                                 + sampleFile.getFullPathName());
        return true;
    }

    juce::AudioFormatManager formatManager;
    formatManager.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader(formatManager.createReaderFor(sampleFile));
    if (reader == nullptr || reader->lengthInSamples <= 0 || reader->numChannels <= 0)
        return false;

    const auto maxSamples = static_cast<juce::int64>(
        juce::jmax(1.0, reader->sampleRate) * 60.0);
    const int samplesToRead = static_cast<int>(
        std::min<juce::int64>(reader->lengthInSamples, maxSamples));
    const int channelsToRead = juce::jlimit(1, 2, static_cast<int>(reader->numChannels));

    auto sample = std::make_shared<FallbackSamplerSample>();
    sample->samples.setSize(channelsToRead, samplesToRead);
    sample->samples.clear();
    sample->sourceSampleRate = reader->sampleRate > 0.0 ? reader->sampleRate : 44100.0;
    sample->rootNote = juce::jlimit(0, 127, rootNote);
    sample->filePath = sampleFile.getFullPathName();

    if (!reader->read(&sample->samples, 0, samplesToRead, 0, true, true))
        return false;

    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    publishFallbackSamplerSample(
        std::static_pointer_cast<const FallbackSamplerSample>(
            sample));
    clearFallbackInstrumentState();
    fallbackInstrumentResetRequested.store(true, std::memory_order_release);
    juce::Logger::writeToLog("TrackProcessor: Loaded fallback sampler sample " + sampleFile.getFullPathName());
    return true;
}

void TrackProcessor::clearFallbackSamplerSample()
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    publishFallbackSamplerSample(nullptr);
    clearFallbackInstrumentState();
    fallbackInstrumentResetRequested.store(true, std::memory_order_release);
}

bool TrackProcessor::hasFallbackSamplerSample() const
{
    auto sample = std::atomic_load_explicit(&fallbackSamplerSample, std::memory_order_acquire);
    return sample != nullptr && sample->samples.getNumSamples() > 0;
}

juce::String TrackProcessor::getFallbackSamplerSamplePath() const
{
    auto sample = std::atomic_load_explicit(&fallbackSamplerSample, std::memory_order_acquire);
    return sample != nullptr ? sample->filePath : juce::String();
}

void TrackProcessor::clearFallbackInstrumentState()
{
    for (auto& channelNotes : fallbackInstrumentNoteActive)
        channelNotes.fill(false);
    for (auto& channelNotes : fallbackInstrumentNoteReleasing)
        channelNotes.fill(false);
    for (auto& channelPhases : fallbackInstrumentPhase)
        channelPhases.fill(0.0f);
    for (auto& channelPhases : fallbackInstrumentPhaseB)
        channelPhases.fill(0.0f);
    for (auto& channelPhases : fallbackInstrumentSubPhase)
        channelPhases.fill(0.0f);
    for (auto& channelFilters : fallbackInstrumentFilterState)
        channelFilters.fill(0.0f);
    for (auto& channelVelocities : fallbackInstrumentVelocity)
        channelVelocities.fill(0.0f);
    for (auto& channelEnvelopes : fallbackInstrumentEnvelope)
        channelEnvelopes.fill(0.0f);
    for (auto& channelAges : fallbackInstrumentVoiceAgeSamples)
        channelAges.fill(0);
    for (auto& channelPositions : fallbackSamplerPosition)
        channelPositions.fill(0.0);
    for (auto& channelIncrements : fallbackSamplerIncrement)
        channelIncrements.fill(0.0);
    fallbackInstrumentPitchBend.fill(0.0f);
    fallbackInstrumentModulation.fill(0.0f);
    fallbackInstrumentModPhase.fill(0.0f);
}

float TrackProcessor::getFallbackInstrumentParam(const juce::String& paramId) const
{
    if (paramId == "attackMs") return fallbackSynthAttackMs.load(std::memory_order_relaxed);
    if (paramId == "releaseMs") return fallbackSynthReleaseMs.load(std::memory_order_relaxed);
    if (paramId == "brightness") return fallbackSynthBrightness.load(std::memory_order_relaxed);
    if (paramId == "detuneCents") return fallbackSynthDetuneCents.load(std::memory_order_relaxed);
    if (paramId == "subLevel") return fallbackSynthSubLevel.load(std::memory_order_relaxed);
    if (paramId == "noiseLevel") return fallbackSynthNoiseLevel.load(std::memory_order_relaxed);
    if (paramId == "outputGainDb") return fallbackSynthOutputGainDb.load(std::memory_order_relaxed);
    if (paramId == "instrumentMode") return fallbackInstrumentMode.load(std::memory_order_relaxed);
    if (paramId == "pianoTone") return fallbackPianoTone.load(std::memory_order_relaxed);
    if (paramId == "pianoBody") return fallbackPianoBody.load(std::memory_order_relaxed);
    if (paramId == "drumKit") return fallbackDrumKit.load(std::memory_order_relaxed);
    if (paramId == "drumTuning") return fallbackDrumTuning.load(std::memory_order_relaxed);
    if (paramId == "drumAmbience") return fallbackDrumAmbience.load(std::memory_order_relaxed);
    return 0.0f;
}

bool TrackProcessor::setFallbackInstrumentParam(const juce::String& paramId, float value)
{
    if (paramId == "attackMs")
    {
        fallbackSynthAttackMs.store(juce::jlimit(0.5f, 2000.0f, value), std::memory_order_relaxed);
        return true;
    }
    if (paramId == "releaseMs")
    {
        fallbackSynthReleaseMs.store(juce::jlimit(5.0f, 5000.0f, value), std::memory_order_relaxed);
        return true;
    }
    if (paramId == "brightness")
    {
        fallbackSynthBrightness.store(juce::jlimit(0.0f, 1.0f, value), std::memory_order_relaxed);
        return true;
    }
    if (paramId == "detuneCents")
    {
        fallbackSynthDetuneCents.store(juce::jlimit(0.0f, 35.0f, value), std::memory_order_relaxed);
        return true;
    }
    if (paramId == "subLevel")
    {
        fallbackSynthSubLevel.store(juce::jlimit(0.0f, 0.8f, value), std::memory_order_relaxed);
        return true;
    }
    if (paramId == "noiseLevel")
    {
        fallbackSynthNoiseLevel.store(juce::jlimit(0.0f, 0.25f, value), std::memory_order_relaxed);
        return true;
    }
    if (paramId == "outputGainDb")
    {
        fallbackSynthOutputGainDb.store(juce::jlimit(-36.0f, 0.0f, value), std::memory_order_relaxed);
        return true;
    }
    if (paramId == "instrumentMode")
    {
        fallbackInstrumentMode.store(juce::jlimit(0.0f, 2.0f, std::round(value)), std::memory_order_relaxed);
        fallbackInstrumentResetRequested.store(true, std::memory_order_release);
        return true;
    }
    if (paramId == "pianoTone")
    {
        fallbackPianoTone.store(juce::jlimit(0.0f, 1.0f, value), std::memory_order_relaxed);
        return true;
    }
    if (paramId == "pianoBody")
    {
        fallbackPianoBody.store(juce::jlimit(0.0f, 1.0f, value), std::memory_order_relaxed);
        return true;
    }
    if (paramId == "drumKit")
    {
        fallbackDrumKit.store(juce::jlimit(0.0f, 2.0f, std::round(value)), std::memory_order_relaxed);
        return true;
    }
    if (paramId == "drumTuning")
    {
        fallbackDrumTuning.store(juce::jlimit(-12.0f, 12.0f, value), std::memory_order_relaxed);
        return true;
    }
    if (paramId == "drumAmbience")
    {
        fallbackDrumAmbience.store(juce::jlimit(0.0f, 1.0f, value), std::memory_order_relaxed);
        return true;
    }

    return false;
}

bool TrackProcessor::hasActiveFallbackInstrumentVoices() const
{
    for (size_t channel = 0; channel < fallbackInstrumentEnvelope.size(); ++channel)
    {
        for (size_t note = 0; note < fallbackInstrumentEnvelope[channel].size(); ++note)
        {
            if (fallbackInstrumentNoteActive[channel][note]
                || fallbackInstrumentNoteReleasing[channel][note]
                || fallbackInstrumentEnvelope[channel][note] > 0.0001f)
                return true;
        }
    }
    return false;
}

void TrackProcessor::handleFallbackInstrumentMidi(const juce::MidiMessage& message, double sampleRate)
{
    const int channelIndex = juce::jlimit(0, 15, message.getChannel() > 0 ? message.getChannel() - 1 : 0);

    if (message.isNoteOn())
    {
        const auto* const samplerSample =
            fallbackSamplerSampleForAudio.load(
                std::memory_order_seq_cst);
        const int note = juce::jlimit(0, 127, message.getNoteNumber());
        fallbackInstrumentNoteActive[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)] = true;
        fallbackInstrumentNoteReleasing[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)] = false;
        fallbackInstrumentVelocity[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)]
            = static_cast<float>(message.getVelocity()) / 127.0f;
        fallbackInstrumentPhase[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)] = 0.0f;
        fallbackInstrumentPhaseB[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)] = 0.13f;
        fallbackInstrumentSubPhase[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)] = 0.31f;
        fallbackInstrumentFilterState[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)] = 0.0f;
        fallbackInstrumentEnvelope[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)]
            = fallbackInstrumentMode.load(std::memory_order_relaxed) >= 1.5f ? 1.0f : 0.0f;
        fallbackInstrumentVoiceAgeSamples[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)] = 0;
        fallbackSamplerPosition[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)] = 0.0;
        fallbackSamplerIncrement[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)]
            = samplerSample != nullptr && sampleRate > 0.0
                ? (samplerSample->sourceSampleRate / sampleRate)
                    * std::pow(2.0, (static_cast<double>(note - samplerSample->rootNote)) / 12.0)
                : 0.0;
        return;
    }

    if (message.isNoteOff())
    {
        const int note = juce::jlimit(0, 127, message.getNoteNumber());
        fallbackInstrumentNoteReleasing[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)] = true;
        return;
    }

    if (message.isAllNotesOff() || message.isAllSoundOff())
    {
        for (int note = 0; note < 128; ++note)
            fallbackInstrumentNoteReleasing[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)] = true;
        return;
    }

    if (message.isController())
    {
        const int controller = message.getControllerNumber();
        if (controller == 1)
        {
            fallbackInstrumentModulation[static_cast<size_t>(channelIndex)]
                = static_cast<float>(message.getControllerValue()) / 127.0f;
            return;
        }
        if (controller == 121)
        {
            fallbackInstrumentModulation[static_cast<size_t>(channelIndex)] = 0.0f;
            fallbackInstrumentPitchBend[static_cast<size_t>(channelIndex)] = 0.0f;
            return;
        }
        if (controller == 120 || controller == 123)
        {
            for (int note = 0; note < 128; ++note)
                fallbackInstrumentNoteReleasing[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)] = true;
        }
        return;
    }

    if (message.isPitchWheel())
    {
        const float normalized = (static_cast<float>(message.getPitchWheelValue()) - 8192.0f) / 8192.0f;
        fallbackInstrumentPitchBend[static_cast<size_t>(channelIndex)] = juce::jlimit(-1.0f, 1.0f, normalized);
    }
}

void TrackProcessor::renderFallbackInstrument(juce::AudioBuffer<float>& buffer,
                                              const juce::MidiBuffer& midiMessages,
                                              int numSamples,
                                              double sampleRate)
{
    if (numSamples <= 0 || sampleRate <= 0.0 || buffer.getNumChannels() <= 0)
        return;

    for (size_t index = 0; index < fallbackAutomationControls.size(); ++index)
    {
        const auto& lane = fallbackAutomation[index];
        if (lane.hasPlaybackData() && shouldApplyAutomation(lane))
        {
            const auto& control = fallbackAutomationControls[index];
            auto value = control.minimum + juce::jlimit(0.0f, 1.0f, lane.eval(blockStartTimeSeconds))
                * (control.maximum - control.minimum);
            if (control.discrete) value = std::round(value);
            setFallbackInstrumentParam(control.id, value);
        }
    }

    if (fallbackInstrumentResetRequested.exchange(false, std::memory_order_acq_rel))
        clearFallbackInstrumentState();

    const int bufferChannels = buffer.getNumChannels();
    const auto* const samplerSample =
        fallbackSamplerSampleForAudio.load(
            std::memory_order_seq_cst);
    const int instrumentMode = juce::jlimit(0, 2, static_cast<int>(std::round(fallbackInstrumentMode.load(std::memory_order_relaxed))));
    const bool useSampler = instrumentMode != 2
        && samplerSample != nullptr
        && samplerSample->samples.getNumSamples() > 1
        && samplerSample->samples.getNumChannels() > 0;
    const float attackMs = juce::jlimit(0.5f, 2000.0f, fallbackSynthAttackMs.load(std::memory_order_relaxed));
    const float releaseMs = juce::jlimit(5.0f, 5000.0f, fallbackSynthReleaseMs.load(std::memory_order_relaxed));
    const float attackStep = 1.0f / juce::jmax(1.0f, static_cast<float>(sampleRate) * attackMs * 0.001f);
    const float releaseStep = 1.0f / juce::jmax(1.0f, static_cast<float>(sampleRate) * releaseMs * 0.001f);
    const float brightness = juce::jlimit(0.0f, 1.0f, fallbackSynthBrightness.load(std::memory_order_relaxed));
    const float detuneCents = juce::jlimit(0.0f, 35.0f, fallbackSynthDetuneCents.load(std::memory_order_relaxed));
    const float detuneFactor = std::pow(2.0f, detuneCents / 1200.0f);
    const float subLevel = juce::jlimit(0.0f, 0.8f, fallbackSynthSubLevel.load(std::memory_order_relaxed));
    const float noiseLevel = juce::jlimit(0.0f, 0.25f, fallbackSynthNoiseLevel.load(std::memory_order_relaxed));
    const float pianoTone = juce::jlimit(0.0f, 1.0f, fallbackPianoTone.load(std::memory_order_relaxed));
    const float pianoBody = juce::jlimit(0.0f, 1.0f, fallbackPianoBody.load(std::memory_order_relaxed));
    const int drumKit = juce::jlimit(0, 2, static_cast<int>(std::round(fallbackDrumKit.load(std::memory_order_relaxed))));
    const float drumTuningFactor = std::pow(2.0f, juce::jlimit(-12.0f, 12.0f, fallbackDrumTuning.load(std::memory_order_relaxed)) / 12.0f);
    const float drumAmbience = juce::jlimit(0.0f, 1.0f, fallbackDrumAmbience.load(std::memory_order_relaxed));
    const float synthGain = useSampler
        ? 0.24f
        : juce::Decibels::decibelsToGain(juce::jlimit(-36.0f, 0.0f, fallbackSynthOutputGainDb.load(std::memory_order_relaxed)));
    const float twoPi = juce::MathConstants<float>::twoPi;

    auto renderSegment = [&] (int startSample, int endSample)
    {
        if (endSample <= startSample)
            return;

        for (int sample = startSample; sample < endSample; ++sample)
        {
            float mixed = 0.0f;
            for (size_t channel = 0; channel < fallbackInstrumentNoteActive.size(); ++channel)
            {
                const float modulation = juce::jlimit(0.0f, 1.0f, fallbackInstrumentModulation[channel]);
                float& modulationPhase = fallbackInstrumentModPhase[channel];
                const float vibratoSemitones = std::sin(modulationPhase) * modulation * 0.35f;
                modulationPhase += twoPi * (5.2f + modulation * 1.8f) / static_cast<float>(sampleRate);
                if (modulationPhase >= twoPi)
                    modulationPhase -= twoPi;

                const float pitchBendFactor = std::pow(2.0f, ((fallbackInstrumentPitchBend[channel] * 2.0f) + vibratoSemitones) / 12.0f);
                for (size_t note = 0; note < fallbackInstrumentNoteActive[channel].size(); ++note)
                {
                    const bool isActive = fallbackInstrumentNoteActive[channel][note];
                    const bool isReleasing = fallbackInstrumentNoteReleasing[channel][note];
                    float& envelope = fallbackInstrumentEnvelope[channel][note];
                    int& voiceAge = fallbackInstrumentVoiceAgeSamples[channel][note];
                    if (!isActive && envelope <= 0.0f)
                        continue;

                    if (instrumentMode == 2)
                    {
                        const float ageSec = static_cast<float>(voiceAge) / static_cast<float>(sampleRate);
                        envelope = std::exp(-ageSec / getDrumDecaySeconds(static_cast<int>(note)));
                        if (envelope < 0.0002f)
                            envelope = 0.0f;
                    }
                    else if (instrumentMode == 1)
                    {
                        if (isActive && !isReleasing)
                            envelope = juce::jmin(1.0f, envelope + juce::jmax(attackStep, 1.0f / juce::jmax(1.0f, static_cast<float>(sampleRate) * 0.003f)));
                        else
                            envelope = juce::jmax(0.0f, envelope - releaseStep * 0.55f);
                    }
                    else if (isActive && !isReleasing)
                    {
                        envelope = juce::jmin(1.0f, envelope + attackStep);
                    }
                    else
                    {
                        envelope = juce::jmax(0.0f, envelope - releaseStep);
                    }

                    if (envelope <= 0.0f)
                    {
                        fallbackInstrumentNoteActive[channel][note] = false;
                        fallbackInstrumentNoteReleasing[channel][note] = false;
                        fallbackInstrumentVelocity[channel][note] = 0.0f;
                        continue;
                    }

                    if (instrumentMode == 2)
                    {
                        const int midiNote = static_cast<int>(note);
                        const float ageSec = static_cast<float>(voiceAge) / static_cast<float>(sampleRate);
                        float& phase = fallbackInstrumentPhase[channel][note];
                        const float baseFreq = getDrumBaseFrequency(midiNote) * drumTuningFactor;
                        const float sweep = (midiNote == 35 || midiNote == 36) ? std::exp(-ageSec / 0.035f) * 72.0f : 0.0f;
                        const float freq = juce::jlimit(20.0f, 8000.0f, baseFreq + sweep);
                        phase += freq / static_cast<float>(sampleRate);
                        if (phase >= 1.0f)
                            phase -= std::floor(phase);

                        const float noise = fastNoise(voiceAge, midiNote);
                        float drum = 0.0f;
                        if (midiNote == 35 || midiNote == 36)
                        {
                            const float body = std::sin(twoPi * phase) * std::exp(-ageSec / (drumKit == 1 ? 0.52f : 0.36f));
                            const float click = noise * std::exp(-ageSec / 0.012f) * (drumKit == 2 ? 0.38f : 0.18f);
                            drum = body * 1.18f + click;
                        }
                        else if (midiNote == 37 || midiNote == 38 || midiNote == 40)
                        {
                            const float snap = noise * std::exp(-ageSec / (drumKit == 1 ? 0.22f : 0.16f));
                            const float body = std::sin(twoPi * phase) * std::exp(-ageSec / 0.12f);
                            drum = snap * (drumKit == 2 ? 0.95f : 0.72f) + body * 0.34f;
                        }
                        else if (midiNote == 42 || midiNote == 44 || midiNote == 46)
                        {
                            const float metal = std::sin(twoPi * phase * 7.1f) * 0.24f + std::sin(twoPi * phase * 11.7f) * 0.18f;
                            drum = (noise * 0.78f + metal) * std::exp(-ageSec / getDrumDecaySeconds(midiNote));
                        }
                        else if (midiNote == 49 || midiNote == 51 || midiNote == 52 || midiNote == 53 || midiNote == 55 || midiNote == 57 || midiNote == 59)
                        {
                            const float shimmer = std::sin(twoPi * phase * 5.3f) * 0.15f + std::sin(twoPi * phase * 9.7f) * 0.12f;
                            drum = (noise * 0.64f + shimmer) * std::exp(-ageSec / getDrumDecaySeconds(midiNote));
                        }
                        else
                        {
                            const float body = std::sin(twoPi * phase) * std::exp(-ageSec / getDrumDecaySeconds(midiNote));
                            drum = body * 0.9f + noise * 0.08f * std::exp(-ageSec / 0.04f);
                        }

                        const float room = std::sin(twoPi * phase * 0.37f + static_cast<float>(midiNote)) * drumAmbience * 0.08f * std::exp(-ageSec / 0.9f);
                        mixed += (drum + room) * fallbackInstrumentVelocity[channel][note] * 0.34f;
                        ++voiceAge;
                    }
                    else if (useSampler)
                    {
                        double& samplePosition = fallbackSamplerPosition[channel][note];
                        const int sourceLength = samplerSample->samples.getNumSamples();
                        if (samplePosition >= static_cast<double>(sourceLength - 1))
                        {
                            fallbackInstrumentNoteActive[channel][note] = false;
                            fallbackInstrumentNoteReleasing[channel][note] = false;
                            fallbackInstrumentVelocity[channel][note] = 0.0f;
                            envelope = 0.0f;
                            continue;
                        }

                        const int index = juce::jlimit(0, sourceLength - 2, static_cast<int>(samplePosition));
                        const float frac = static_cast<float>(samplePosition - static_cast<double>(index));
                        const int sourceChannels = samplerSample->samples.getNumChannels();
                        float sampleValue = 0.0f;
                        for (int sourceChannel = 0; sourceChannel < sourceChannels; ++sourceChannel)
                        {
                            const int i0 = juce::jlimit(0, sourceLength - 1, index - 1);
                            const int i1 = juce::jlimit(0, sourceLength - 1, index);
                            const int i2 = juce::jlimit(0, sourceLength - 1, index + 1);
                            const int i3 = juce::jlimit(0, sourceLength - 1, index + 2);
                            sampleValue += cubicInterpolate(samplerSample->samples.getSample(sourceChannel, i0),
                                                            samplerSample->samples.getSample(sourceChannel, i1),
                                                            samplerSample->samples.getSample(sourceChannel, i2),
                                                            samplerSample->samples.getSample(sourceChannel, i3),
                                                            frac);
                        }
                        sampleValue /= static_cast<float>(sourceChannels);
                        mixed += sampleValue * envelope * fallbackInstrumentVelocity[channel][note] * synthGain;
                        samplePosition += fallbackSamplerIncrement[channel][note] * static_cast<double>(pitchBendFactor);
                        ++voiceAge;
                    }
                    else if (instrumentMode == 1)
                    {
                        const float frequency = static_cast<float>(juce::MidiMessage::getMidiNoteInHertz(static_cast<int>(note))) * pitchBendFactor;
                        const float phaseDelta = juce::jlimit(0.0f, 0.49f, frequency / static_cast<float>(sampleRate));
                        float& phase = fallbackInstrumentPhase[channel][note];
                        const float ageSec = static_cast<float>(voiceAge) / static_cast<float>(sampleRate);
                        const float noteBright = juce::jlimit(0.35f, 1.35f, 0.72f + (static_cast<float>(note) - 60.0f) * 0.008f);
                        const float decay = std::exp(-ageSec / (0.85f + pianoBody * 2.6f + (1.0f - noteBright) * 0.4f));
                        const float hammer = fastNoise(voiceAge, static_cast<int>(note)) * std::exp(-ageSec / 0.012f) * (0.03f + pianoTone * 0.05f);
                        const float fundamental = std::sin(twoPi * phase) * (0.82f + pianoBody * 0.28f);
                        const float partial2 = std::sin(twoPi * phase * 2.003f) * (0.24f + pianoTone * 0.20f) * std::exp(-ageSec / 1.1f);
                        const float partial3 = std::sin(twoPi * phase * 3.011f) * (0.13f + pianoTone * 0.15f) * std::exp(-ageSec / 0.74f);
                        const float partial5 = std::sin(twoPi * phase * 5.031f) * (0.04f + pianoTone * 0.08f) * std::exp(-ageSec / 0.42f);
                        const float piano = (fundamental + partial2 + partial3 + partial5 + hammer) * decay;
                        mixed += piano * envelope * fallbackInstrumentVelocity[channel][note] * synthGain * 0.92f;

                        phase += phaseDelta;
                        if (phase >= 1.0f)
                            phase -= std::floor(phase);
                        ++voiceAge;
                    }
                    else
                    {
                        const float frequency = static_cast<float>(juce::MidiMessage::getMidiNoteInHertz(static_cast<int>(note))) * pitchBendFactor;
                        const float phaseDeltaA = juce::jlimit(0.0f, 0.49f, frequency / static_cast<float>(sampleRate));
                        const float phaseDeltaB = juce::jlimit(0.0f, 0.49f, (frequency * detuneFactor) / static_cast<float>(sampleRate));
                        const float subDelta = juce::jlimit(0.0f, 0.49f, (frequency * 0.5f) / static_cast<float>(sampleRate));
                        float& phaseA = fallbackInstrumentPhase[channel][note];
                        float& phaseB = fallbackInstrumentPhaseB[channel][note];
                        float& subPhase = fallbackInstrumentSubPhase[channel][note];
                        float& filterState = fallbackInstrumentFilterState[channel][note];

                        const float sawA = polyBlepSaw(phaseA, phaseDeltaA);
                        const float sawB = polyBlepSaw(phaseB, phaseDeltaB);
                        const float pulseWidth = 0.48f + 0.12f * std::sin(modulationPhase + static_cast<float>(note) * 0.07f);
                        const float square = polyBlepSquare(phaseA, phaseDeltaA, pulseWidth);
                        const float sub = polyBlepSquare(subPhase, subDelta, 0.5f);
                        const float air = std::sin((phaseA * 91.7f + phaseB * 53.1f + static_cast<float>(note)) * twoPi) * noiseLevel;

                        float tone = (sawA * 0.42f + sawB * 0.32f + square * (0.10f + 0.16f * brightness)
                                      + sub * subLevel + air) / (0.92f + subLevel + noiseLevel);
                        const float cutoff = juce::jlimit(220.0f, 18000.0f,
                                                          520.0f + brightness * 8600.0f
                                                          + frequency * (1.2f + brightness * 5.0f)
                                                          + envelope * 3200.0f);
                        const float filterAlpha = juce::jlimit(0.001f, 0.98f,
                                                               1.0f - std::exp(-twoPi * cutoff / static_cast<float>(sampleRate)));
                        filterState += filterAlpha * (tone - filterState);
                        tone = filterState;

                        mixed += tone * envelope * fallbackInstrumentVelocity[channel][note] * synthGain;

                        phaseA += phaseDeltaA;
                        phaseB += phaseDeltaB;
                        subPhase += subDelta;
                        if (phaseA >= 1.0f) phaseA -= std::floor(phaseA);
                        if (phaseB >= 1.0f) phaseB -= std::floor(phaseB);
                        if (subPhase >= 1.0f) subPhase -= std::floor(subPhase);
                        ++voiceAge;
                    }
                }
            }

            mixed = juce::jlimit(-0.75f, 0.75f, mixed);
            for (int channel = 0; channel < bufferChannels; ++channel)
                buffer.addSample(channel, sample, mixed);
        }
    };

    int cursor = 0;
    for (const auto metadata : midiMessages)
    {
        const int eventSample = juce::jlimit(0, numSamples, metadata.samplePosition);
        renderSegment(cursor, eventSample);
        handleFallbackInstrumentMidi(metadata.getMessage(), sampleRate);
        cursor = eventSample;
    }
    renderSegment(cursor, numSamples);
}

bool TrackProcessor::enqueueMidiMessage(const juce::MidiMessage& message, int sampleOffset)
{
    const juce::ScopedLock producerGuard(midiProducerLock);
    int writeIndex = midiQueueWriteIndex.load(std::memory_order_relaxed);
    const int nextIndex = (writeIndex + 1) % MIDI_QUEUE_CAPACITY;
    const int readIndex = midiQueueReadIndex.load(std::memory_order_acquire);

    if (nextIndex == readIndex)
    {
        midiQueueOverflowCount.fetch_add(1, std::memory_order_relaxed);
        midiInputRecoveryRequested.store(true, std::memory_order_release);
        allNotesOffRequested.store(true, std::memory_order_release);
        return false;
    }

    pendingMidiQueue[static_cast<size_t>(writeIndex)].message = message;
    pendingMidiQueue[static_cast<size_t>(writeIndex)].sampleOffset = sampleOffset;
    pendingMidiQueue[static_cast<size_t>(writeIndex)].epoch = midiInputEpoch.load(std::memory_order_acquire);
    midiQueueWriteIndex.store(nextIndex, std::memory_order_release);
    return true;
}

TrackProcessor::ScheduledMIDISnapshot::ScheduledMIDISnapshot(std::vector<ScheduledMIDIClip> source)
    : clips(std::move(source))
{
    size_t total=0;
    for(auto& clip:clips)
    {
        // Projection normally supplies sorted data; direct/imported callers get
        // the same stable ordering contract before the audio thread sees it.
        clip.events.erase(std::remove_if(clip.events.begin(),clip.events.end(),[](const auto& event){return !std::isfinite(event.timestampSeconds);}),clip.events.end());
        if (std::isfinite(clip.duration) && clip.duration > 0)
            for (auto& event : clip.events)
                if (event.message.isNoteOff() && event.timestampSeconds > clip.duration)
                    event.timestampSeconds = clip.duration;
        std::stable_sort(clip.events.begin(),clip.events.end(),[](const auto& a,const auto& b){return a.timestampSeconds<b.timestampSeconds;});
        total+=clip.events.size();
    }
    chronological.reserve(total);
    for(size_t clipIndex=0;clipIndex<clips.size();++clipIndex)
    {
        const auto& clip=clips[clipIndex];
        if(!std::isfinite(clip.startTime)||!std::isfinite(clip.duration)||clip.duration<=0)continue;
        for(size_t eventIndex=0;eventIndex<clip.events.size();++eventIndex)
        {
            const auto& event = clip.events[eventIndex];
            const double relative = event.timestampSeconds;
            const double time = clip.startTime + relative;
            // A note-off at the right edge closes a contained note; all other
            // events use the half-open clip interval, consistently for play/seek.
            const bool inside = relative >= 0 && (relative < clip.duration
                || (relative == clip.duration && event.message.isNoteOff()));
            if (inside && std::isfinite(time)) chronological.push_back({time,clipIndex,eventIndex});
        }
    }
    std::stable_sort(chronological.begin(),chronological.end(),[](const auto& a,const auto& b){return a.time<b.time;});
    prepareMIDINoteLifetimes(chronological, [&](const auto& entry) -> const juce::MidiMessage& { return clips[entry.clip].events[entry.event].message; });
}

void TrackProcessor::setScheduledMIDIClips(std::vector<ScheduledMIDIClip> clips)
{
    auto sharedClips = std::make_shared<const ScheduledMIDISnapshot>(std::move(clips));
    publishScheduledMIDIClips(
        std::move(sharedClips));
    requestMIDIChase();
}

void TrackProcessor::markActiveMIDINoteState(const juce::MidiMessage& message)
{
    if (message.getChannel() <= 0)
        return;

    const int channelIndex = juce::jlimit(0, 15, message.getChannel() - 1);
    const auto nowMs = juce::Time::getMillisecondCounter();

    if (message.isNoteOn())
    {
        const int note = juce::jlimit(0, 127, message.getNoteNumber());
        auto& count = activeMIDINotes[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)];
        if (count < std::numeric_limits<juce::uint32>::max()) ++count;
        midiNoteCurrentlyActive[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)].store(true, std::memory_order_relaxed);
        midiNoteLastOnMs[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)].store(nowMs, std::memory_order_relaxed);
        midiNoteLastVelocity[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)]
            .store(juce::jlimit(0, 127, static_cast<int>(message.getVelocity())), std::memory_order_relaxed);
    }
    else if (message.isNoteOff())
    {
        const int note = juce::jlimit(0, 127, message.getNoteNumber());
        auto& count = activeMIDINotes[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)];
        if (count > 0) --count;
        midiNoteCurrentlyActive[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)].store(count > 0, std::memory_order_relaxed);
        midiNoteLastOffMs[static_cast<size_t>(channelIndex)][static_cast<size_t>(note)].store(nowMs, std::memory_order_relaxed);
    }
    else if (message.isAllNotesOff() || message.isAllSoundOff())
    {
        for (auto& noteActive : activeMIDINotes[static_cast<size_t>(channelIndex)])
            noteActive = false;
        for (size_t note = 0; note < midiNoteCurrentlyActive[static_cast<size_t>(channelIndex)].size(); ++note)
        {
            midiNoteCurrentlyActive[static_cast<size_t>(channelIndex)][note].store(false, std::memory_order_relaxed);
            midiNoteLastOffMs[static_cast<size_t>(channelIndex)][note].store(nowMs, std::memory_order_relaxed);
        }
    }
}

std::vector<TrackProcessor::MIDINoteActivity> TrackProcessor::getRecentMIDINoteActivity(juce::uint32 maxAgeMs) const
{
    std::vector<MIDINoteActivity> result;
    result.reserve(16);
    const auto nowMs = juce::Time::getMillisecondCounter();
    const auto safeMaxAgeMs = juce::jmax(static_cast<juce::uint32>(1), maxAgeMs);

    for (size_t channel = 0; channel < midiNoteLastOnMs.size(); ++channel)
    {
        for (size_t note = 0; note < midiNoteLastOnMs[channel].size(); ++note)
        {
            const auto lastOnMs = midiNoteLastOnMs[channel][note].load(std::memory_order_relaxed);
            const auto lastOffMs = midiNoteLastOffMs[channel][note].load(std::memory_order_relaxed);
            const auto latestMs = juce::jmax(lastOnMs, lastOffMs);
            if (latestMs == 0)
                continue;

            const auto ageMs = nowMs - latestMs;
            if (ageMs > safeMaxAgeMs)
                continue;

            MIDINoteActivity activity;
            activity.note = static_cast<int>(note);
            activity.channel = static_cast<int>(channel) + 1;
            activity.velocity = midiNoteLastVelocity[channel][note].load(std::memory_order_relaxed);
            activity.active = midiNoteCurrentlyActive[channel][note].load(std::memory_order_relaxed);
            activity.ageMs = ageMs;
            result.push_back(activity);
        }
    }

    return result;
}

void TrackProcessor::appendScheduledMIDIToBuffer(juce::MidiBuffer& destination,
                                                 const ScheduledMIDISnapshot* const clips,
                                                 double blockTimeSeconds,
                                                 int numSamples, double sampleRate) const
{
    if (clips == nullptr || clips->empty() || sampleRate <= 0.0)
        return;

    // Quantize absolute times once to the sample clock. Flooring a relative
    // double delta could move an event one sample early depending on block size.
    const double firstSample = std::round(blockTimeSeconds * sampleRate);
    const double endSample = firstSample + numSamples;
    const auto first = std::lower_bound(clips->chronological.begin(), clips->chronological.end(), firstSample,
        [sampleRate](const auto& event, double sample) { return std::round(event.time * sampleRate) < sample; });
    for (auto current = first; current != clips->chronological.end()
         && std::round(current->time * sampleRate) < endSample; ++current)
    {
        const auto& clip=clips->clips[current->clip];
        // The immutable schedule already clips event lifetimes. In particular,
        // a Note Off at the clip end must play even at a block boundary.
        const auto& event=clip.events[current->event];
        const int sampleOffset = static_cast<int>(std::round(current->time * sampleRate) - firstSample);
        destination.addEvent(event.message,sampleOffset);
    }
}

void TrackProcessor::appendScheduledMIDIChaseToBuffer(juce::MidiBuffer& destination,
                                                      const ScheduledMIDISnapshot* const clips,
                                                      double blockTimeSeconds,
                                                      double sampleRate)
{
    if (clips == nullptr || clips->empty() || sampleRate <= 0.0)
        return;

    MIDIParameterChase parameterChase;
    MIDIChaseZones zones;
    MIDIChaseGestures<ScheduledMIDISnapshot::Entry> gestures;
    std::array<std::array<bool,128>,16> soundingKeys {};
    std::array<const ScheduledMIDISnapshot::Entry*,16> sostenutoCapture {};
    std::array<std::array<const ScheduledMIDIEvent*, 128>, 16> ccChase {};
    std::array<std::array<const ScheduledMIDIEvent*, 128>, 16> polyPressureChase {};
    std::array<const ScheduledMIDIEvent*, 16> pitchBendChase {};
    std::array<const ScheduledMIDIEvent*, 16> pressureChase {};
    std::array<const ScheduledMIDIEvent*, 16> programChase {};
    std::array<std::array<const ScheduledMIDIEvent*, 2>, 16> programBankChase {};
    const double seekSample = std::round(blockTimeSeconds * sampleRate);
    const auto sampleOf = [sampleRate](double time) { return std::round(time * sampleRate); };
    const auto eligible = [&](const ScheduledMIDISnapshot::Entry& entry)
    {
        const auto& clip=clips->clips[entry.clip];const auto& message=clip.events[entry.event].message;
        return message.isNoteOn()&&sampleOf(entry.time)<seekSample&&sampleOf(clip.startTime+clip.duration)>seekSample
            &&std::isfinite(entry.noteOffTime)&&sampleOf(entry.soundingEndTime)>=seekSample;
    };

    for(const auto& ordered:clips->chronological)
    {
        if(sampleOf(ordered.time)>=seekSample)break;
        const auto& clip=clips->clips[ordered.clip];
        if (sampleOf(clip.startTime) > seekSample) continue;
        const size_t eventIndex=ordered.event;
        const auto& event=clip.events[eventIndex];
        const auto& message=event.message;
        // Channel state persists beyond the clip that emitted it. Notes and
        // per-note pressure retain the existing containing-clip lifetime: an
        // ended clip must never resurrect a voice, including a pedal-held one.
        const bool clipContainsSeek = sampleOf(clip.startTime + clip.duration) > seekSample;
        const int channelIndex = juce::jlimit(0, 15, message.getChannel() - 1);
        const auto sender = static_cast<size_t>(channelIndex);
        if (zones.member(sender) && (clipContainsSeek || !message.isAftertouch())
            && gestures.observe(sender,message,eligible(ordered) ? &ordered : nullptr))
            continue;
        if (!clipContainsSeek && (message.isNoteOnOrOff() || message.isAftertouch())) continue;
        const double absoluteEventTime=ordered.time;
        if (message.isNoteOn())
            polyPressureChase[static_cast<size_t>(channelIndex)][static_cast<size_t>(message.getNoteNumber())]=nullptr;
        else if (message.isController())
        {
            parameterChase.add(message, absoluteEventTime);
            const int number = message.getControllerNumber();
            const auto change = zones.control(sender,number,message.getControllerValue());
            if (change.receivers) for (size_t ch=0;ch<16;++ch)
            {
                if (!(change.receivers & (1u<<ch))) continue;
                const bool reset = change.reassigned || (zones.zoned(ch) && number==121);
                const bool silence = zones.zoned(ch) && (number==120 || number>=123);
                if (reset || silence)
                {
                    gestures.clear(ch,change.reassigned || silence);
                    ccChase[ch][64] = ccChase[ch][66] = nullptr;
                    polyPressureChase[ch].fill(nullptr);
                }
                if (reset)
                {
                    pitchBendChase[ch] = pressureChase[ch] = nullptr;
                    for (int cc : {1,4,11,67,74}) ccChase[ch][static_cast<size_t>(cc)] = nullptr;
                }
                if (change.reassigned)
                {
                    // Reset All Controllers preserves both parts of the
                    // channel volume. A new owner starts with its own mix.
                    ccChase[ch][7] = ccChase[ch][39] = nullptr;
                    for (size_t cc=120;cc<128;++cc) ccChase[ch][cc] = nullptr;
                }
                // Use the first effective rise, even if the physical pedal
                // changes from local to manager while held, or vice versa.
                auto& edge = sostenutoCapture[ch];
                if (!zones.sostenuto(ch)) edge = nullptr;
                else if (!edge || change.reassigned) edge = &ordered;
            }
            if (MIDIParameterChase::isParameterController(number)) continue;
            if (number == 121)
            {
                // RP-015 preserves banks/programs, volume/pan, sound/effect
                // controls and parameter values. The reset itself supplies
                // defaults; stale pre-reset expression must not be replayed.
                for (size_t controller = 0; controller < 128; ++controller)
                    if (!(controller == 0 || controller == 32 || controller == 7 || controller == 39
                        || controller == 10 || controller == 42 || (controller >= 70 && controller <= 79)
                        || (controller >= 91 && controller <= 95) || controller >= 120))
                        ccChase[static_cast<size_t>(channelIndex)][controller] = nullptr;
                pitchBendChase[static_cast<size_t>(channelIndex)] = nullptr;
                pressureChase[static_cast<size_t>(channelIndex)] = nullptr;
                polyPressureChase[static_cast<size_t>(channelIndex)].fill(nullptr);
            }
            else if (number == 120)
                polyPressureChase[static_cast<size_t>(channelIndex)].fill(nullptr);
            ccChase[static_cast<size_t>(channelIndex)]
                   [static_cast<size_t>(juce::jlimit(0, 127, number))] = &event;
        }
        else if (message.isPitchWheel())
        {
            pitchBendChase[static_cast<size_t>(channelIndex)] = &event;
        }
        else if (message.isChannelPressure())
        {
            pressureChase[static_cast<size_t>(channelIndex)] = &event;
        }
        else if (message.isAftertouch())
        {
            polyPressureChase[static_cast<size_t>(channelIndex)][static_cast<size_t>(message.getNoteNumber())] = &event;
        }
        else if (message.isProgramChange())
        {
            programChase[static_cast<size_t>(channelIndex)] = &event;
            programBankChase[static_cast<size_t>(channelIndex)] = {
                ccChase[static_cast<size_t>(channelIndex)][0], ccChase[static_cast<size_t>(channelIndex)][32] };
        }
    }

    for (size_t channel = 0; channel < 16; ++channel)
    {
        if (const auto* reset = ccChase[channel][121]) destination.addEvent(reset->message, 0);
        if(zones.sourceDown(channel))destination.addEvent(juce::MidiMessage::controllerEvent(static_cast<int>(channel)+1,66,0),0);
        if (const auto* event = programChase[channel])
        {
            for (const auto* bank : programBankChase[channel]) if (bank != nullptr) destination.addEvent(bank->message, 0);
            destination.addEvent(event->message, 0);
        }
    }

    parameterChase.append(destination,zones);

    // A zone panic clears inherited pedals. Replay it before the later pedal
    // state, instead of letting the numerical CC order undo that state.
    for (size_t channel=0;channel<16;++channel) if (zones.zoned(channel))
        for (size_t cc=120;cc<128;++cc) if (cc==120 || cc>=123)
            if (auto& event=ccChase[channel][cc])
            {
                destination.addEvent(event->message,0);
                event=nullptr;
            }

    for (const auto* event : pitchBendChase)
        if (event != nullptr)
            destination.addEvent(event->message, 0);

    for (const auto* event : pressureChase)
        if (event != nullptr)
            destination.addEvent(event->message, 0);

    for (const auto& channelCCs : ccChase)
        for (const auto* event : channelCCs)
            if (event != nullptr && event->message.getControllerNumber() != 121
                && !(event->message.getControllerNumber()==66&&event->message.getControllerValue()>=64))
                destination.addEvent(event->message, 0);

    const auto captured = [&](const ScheduledMIDISnapshot::Entry& entry,size_t channel)
    {
        const auto* capture=sostenutoCapture[channel];
        return capture!=nullptr&& &entry<capture
            &&entry.noteOffEvent>=static_cast<size_t>(capture-clips->chronological.data());
    };
    const auto release = [&](const ScheduledMIDISnapshot::Entry& entry)
    {
        if(sampleOf(entry.noteOffTime)>=seekSample)return;
        const auto& original=clips->clips[entry.clip].events[entry.event].message;
        if(entry.noteOffEvent<clips->chronological.size())
        {
            const auto& off=clips->chronological[entry.noteOffEvent];const auto& message=clips->clips[off.clip].events[off.event].message;
            if(message.isNoteOff()){destination.addEvent(message,0);return;}
        }
        destination.addEvent(juce::MidiMessage::noteOff(original.getChannel(),original.getNoteNumber()),0);
    };
    // Restore released sustain-only duplicates before the sostenuto capture.
    // Then capture its held set and release its already-released keys before
    // introducing later duplicates, preserving FIFO Note Off ownership.
    for(int phase=0;phase<3;++phase)
    {
        for(const auto& entry:clips->chronological)
        {
            if(sampleOf(entry.time)>=seekSample)break;
            if(!eligible(entry))continue;
            const auto& message=clips->clips[entry.clip].events[entry.event].message;const auto channel=static_cast<size_t>(message.getChannel()-1);
            const bool heldBySostenuto=captured(entry,channel);
            const bool beforeCapture=sostenutoCapture[channel]!=nullptr&& &entry<sostenutoCapture[channel];
            const int group=heldBySostenuto?1:beforeCapture?0:2;
            if(group!=phase)continue;
            if (zones.member(channel)) gestures.beforeNote(destination,channel,entry);
            destination.addEvent(message,0);soundingKeys[channel][static_cast<size_t>(message.getNoteNumber())]=true;
            if(phase!=1)release(entry);
        }
        if(phase==1)
        {
            for(size_t channel=0;channel<16;++channel)
                if(zones.sourceDown(channel)&&ccChase[channel][66]!=nullptr)destination.addEvent(ccChase[channel][66]->message,0);
            for(const auto& entry:clips->chronological)
            {
                if(sampleOf(entry.time)>=seekSample)break;
                if(eligible(entry)&&captured(entry,static_cast<size_t>(clips->clips[entry.clip].events[entry.event].message.getChannel()-1)))release(entry);
            }
        }
    }
    for (size_t channel=0;channel<16;++channel)
        if (zones.member(channel)) gestures.pending(destination,channel);
    // Poly pressure belongs to a sounding key, unlike channel pressure. Emit
    // it after chased Note On so instruments can bind it to the restored voice.
    for (size_t channel = 0; channel < 16; ++channel)
        for (size_t note = 0; note < 128; ++note)
            if (soundingKeys[channel][note] && polyPressureChase[channel][note] != nullptr)
                destination.addEvent(polyPressureChase[channel][note]->message, 0);
}

void TrackProcessor::appendQueuedMIDIToBuffer(juce::MidiBuffer& destination, int numSamples)
{
    int readIndex = midiQueueReadIndex.load(std::memory_order_relaxed);
    const int writeIndex = midiQueueWriteIndex.load(std::memory_order_acquire);

    while (readIndex != writeIndex)
    {
        auto& queuedEvent = pendingMidiQueue[static_cast<size_t>(readIndex)];
        int sampleOffset = juce::jlimit(0, juce::jmax(0, numSamples - 1), queuedEvent.sampleOffset);
        if (queuedEvent.epoch == midiInputEpoch.load(std::memory_order_acquire))
            destination.addEvent(queuedEvent.message, sampleOffset);

        readIndex = (readIndex + 1) % MIDI_QUEUE_CAPACITY;
        midiQueueReadIndex.store(readIndex, std::memory_order_release);
    }
}

void TrackProcessor::applyMIDIAutomationToBuffer(juce::MidiBuffer& destination, double blockTimeSeconds,
                                                 int numSamples, double sampleRate,
                                                 const MIDICCAutomationRouteSnapshot* ccRoutes)
{
    if (numSamples <= 0 || sampleRate <= 0.0)
        return;

    const bool velocityActive = midiVelocityScaleAutomation.hasPlaybackData()
                             && shouldApplyAutomation(midiVelocityScaleAutomation);
    const bool pitchBendActive = midiPitchBendAutomation.hasPlaybackData()
                              && shouldApplyAutomation(midiPitchBendAutomation);
    const bool channelPressureActive = midiChannelPressureAutomation.hasPlaybackData()
                                    && shouldApplyAutomation(midiChannelPressureAutomation);
    const bool hasCCRoutedAutomation =
        ccRoutes != nullptr
        && ! ccRoutes->empty();

    if (!velocityActive && !pitchBendActive && !channelPressureActive && !hasCCRoutedAutomation)
        return;

    juce::MidiBuffer transformed;

    if (velocityActive)
    {
        for (const auto metadata : destination)
        {
            auto message = metadata.getMessage();
            if (message.isNoteOn())
            {
                const double eventTime = blockTimeSeconds + static_cast<double>(metadata.samplePosition) / sampleRate;
                const float scale = juce::jlimit(0.0f, 2.0f, midiVelocityScaleAutomation.eval(eventTime));
                const int velocity = juce::jlimit(1, 127, static_cast<int>(std::round(message.getVelocity() * scale)));
                message = juce::MidiMessage::noteOn(message.getChannel(), message.getNoteNumber(), static_cast<juce::uint8>(velocity));
            }
            transformed.addEvent(message, metadata.samplePosition);
        }
    }
    else
    {
        transformed = destination;
    }

    auto addForConfiguredChannels = [this, &transformed] (auto createMessage)
    {
        const int configuredChannel = juce::jlimit(
            0,
            16,
            midiChannel.load(
                std::memory_order_acquire));
        if (configuredChannel > 0)
        {
            transformed.addEvent(createMessage(configuredChannel), 0);
            return;
        }

        for (int channel = 1; channel <= 16; ++channel)
            transformed.addEvent(createMessage(channel), 0);
    };

    if (pitchBendActive)
    {
        const float bend = juce::jlimit(-1.0f, 1.0f, midiPitchBendAutomation.eval(blockTimeSeconds));
        const int wheel = juce::jlimit(0, 16383, static_cast<int>(std::round((bend + 1.0f) * 8191.5f)));
        addForConfiguredChannels([wheel] (int channel) { return juce::MidiMessage::pitchWheel(channel, wheel); });
    }

    if (channelPressureActive)
    {
        const int pressure = juce::jlimit(0, 127, static_cast<int>(std::round(midiChannelPressureAutomation.eval(blockTimeSeconds))));
        addForConfiguredChannels([pressure] (int channel) { return juce::MidiMessage::channelPressureChange(channel, pressure); });
    }

    if (hasCCRoutedAutomation)
    {
        for (const auto& route : *ccRoutes)
        {
            if (!route || !route->automation || route->controller < 0 || route->controller > 127)
                continue;
            if (!shouldApplyAutomation(*route->automation) || !route->automation->hasPlaybackData())
                continue;

            const int controller = route->controller;
            const int value = juce::jlimit(0, 127, static_cast<int>(std::round(route->automation->eval(blockTimeSeconds))));
            addForConfiguredChannels([controller, value] (int channel)
            {
                return juce::MidiMessage::controllerEvent(channel, controller, value);
            });
        }
    }

    destination.swapWith(transformed);
}

bool TrackProcessor::hasQueuedMIDI() const
{
    return allNotesOffRequested.load(
               std::memory_order_acquire)
        || midiQueueReadIndex.load(
               std::memory_order_acquire)
            != midiQueueWriteIndex.load(
                std::memory_order_acquire);
}

bool TrackProcessor::hasScheduledMIDIClips() const
{
    auto clips = std::atomic_load_explicit(&scheduledMIDIClips, std::memory_order_acquire);
    return clips && !clips->empty();
}

std::vector<TrackProcessor::ScheduledMIDIClip> TrackProcessor::getScheduledMIDIClipSnapshot() const
{
    auto clips = std::atomic_load_explicit(&scheduledMIDIClips, std::memory_order_acquire);
    return clips ? clips->clips : std::vector<ScheduledMIDIClip>();
}

int TrackProcessor::getScheduledMIDIClipCount() const
{
    auto clips = std::atomic_load_explicit(&scheduledMIDIClips, std::memory_order_acquire);
    return clips ? static_cast<int>(clips->size()) : 0;
}

int TrackProcessor::getScheduledMIDIEventCount() const
{
    auto clips = std::atomic_load_explicit(&scheduledMIDIClips, std::memory_order_acquire);
    if (!clips)
        return 0;

    int count = 0;
    for (const auto& clip : *clips)
        count += static_cast<int>(clip.events.size());
    return count;
}

bool TrackProcessor::hasScheduledMIDIInBlock(
    double blockTimeSeconds,
    int numSamples,
    double sampleRate,
    const ScheduledMIDISnapshot* const clips) const
{
    if (clips == nullptr || clips->empty() || sampleRate <= 0.0)
        return false;

    const double blockEndTimeSeconds = blockTimeSeconds + (static_cast<double>(numSamples) / sampleRate);
    const auto first=std::lower_bound(clips->chronological.begin(),clips->chronological.end(),blockTimeSeconds,[](const auto& event,double time){return event.time<time;});
    // The prepared timeline already enforces clip bounds and includes closing
    // Note Off at the right edge. That edge must keep this block scheduled.
    return first != clips->chronological.end() && first->time < blockEndTimeSeconds;
}

void TrackProcessor::prepareLauncherMIDI()
{
    if (launcherMIDIMerger) return;
    auto owner = std::make_unique<LauncherMIDIMerger>();
    owner->transformLauncher = [this](const juce::MidiMessage& message, int sample) {
        if (!midiVelocityScaleAutomation.hasPlaybackData() || !shouldApplyAutomation(midiVelocityScaleAutomation)) return message;
        const float scale = juce::jlimit(0.0f, 2.0f, midiVelocityScaleAutomation.eval(launcherBlockSeconds + sample / launcherBlockRate));
        return juce::MidiMessage::noteOn(message.getChannel(), message.getNoteNumber(), static_cast<juce::uint8>(juce::jlimit(1,127,static_cast<int>(std::round(message.getVelocity()*scale)))));
    };
    launcherMIDIMerger = std::move(owner);
    launcherMIDIMergerForAudio.store(launcherMIDIMerger.get(), std::memory_order_release);
}

void TrackProcessor::buildMidiBuffer(juce::MidiBuffer& destination, double blockTimeSeconds,
                                     int numSamples, double sampleRate, bool playing, bool suppressNotes, bool includeLiveInput,
                                     const juce::MidiBuffer* launcherMIDI, juce::uint64 launcherEpoch)
{
    destination.clear();
    if (numSamples <= 0 || !std::isfinite(sampleRate) || sampleRate <= 0 || !std::isfinite(blockTimeSeconds)) return;
    suppressNotes = suppressNotes || (isMuted.load(std::memory_order_acquire)
        && !ignoreStaticMuteDuringProcessing.load(std::memory_order_relaxed)
        && !(muteAutomation.hasPlaybackData() && shouldApplyAutomation(muteAutomation)));
    const bool recoverInput = midiInputRecoveryRequested.exchange(false, std::memory_order_acq_rel);
    if (recoverInput || suppressNotes) {
        // Consumer-side retirement of a compromised/muted burst. The producer
        // may append after this snapshot; those events remain for the next call.
        midiQueueReadIndex.store(midiQueueWriteIndex.load(std::memory_order_acquire), std::memory_order_release);
        if (recoverInput) allNotesOffRequested.store(true, std::memory_order_release);
    }
    const bool requestedReset = allNotesOffRequested.exchange(false, std::memory_order_acq_rel);
    if (requestedReset)
    {
        for (size_t channel = 0;
             channel < activeMIDINotes.size();
             ++channel)
        {
            for (size_t note = 0;
                 note < activeMIDINotes[channel].size();
                 ++note)
            {
                if (! activeMIDINotes[channel][note])
                    continue;

                destination.addEvent(
                    juce::MidiMessage::noteOff(
                        static_cast<int>(channel) + 1,
                        static_cast<int>(note)),
                    0);
                activeMIDINotes[channel][note] =
                    false;
            }

            const int midiChannelNumber =
                static_cast<int>(channel) + 1;
            destination.addEvent(
                juce::MidiMessage::allNotesOff(
                    midiChannelNumber),
                0);
            destination.addEvent(
                juce::MidiMessage::controllerEvent(
                    midiChannelNumber, 64, 0),
                0);
            destination.addEvent(juce::MidiMessage::controllerEvent(midiChannelNumber, 66, 0), 0);
            destination.addEvent(
                juce::MidiMessage::controllerEvent(
                    midiChannelNumber, 120, 0),
                0);
            destination.addEvent(
                juce::MidiMessage::controllerEvent(
                    midiChannelNumber, 121, 0),
                0);
            destination.addEvent(
                juce::MidiMessage::controllerEvent(
                    midiChannelNumber, 123, 0),
                0);
            destination.addEvent(
                juce::MidiMessage::pitchWheel(
                    midiChannelNumber, 8192),
                0);
        }
    }

    // Cleanup precedes fresh same-sample input; pre-reset queued events cannot
    // resurrect a stopped/soloed note when the route becomes audible again.
    if (includeLiveInput && !recoverInput && !suppressNotes) appendQueuedMIDIToBuffer(destination, numSamples);
    if (playing && !suppressNotes
        && hasScheduledMIDIClipsForAudio.load(
            std::memory_order_acquire))
    {
        const ScopedTrackRealtimeReader scheduledMIDIReadGuard(
            scheduledMIDIAudioReaders);
        const auto* const scheduledClips =
            scheduledMIDIClipsForAudio.load(
                std::memory_order_seq_cst);
        if (scheduledMIDIChaseRequested.exchange(false, std::memory_order_acq_rel))
        {
            appendScheduledMIDIChaseToBuffer(
                destination,
                scheduledClips,
                blockTimeSeconds,
                sampleRate);
        }
        appendScheduledMIDIToBuffer(
            destination,
            scheduledClips,
            blockTimeSeconds,
            numSamples,
            sampleRate);
    }

    const bool hasMIDIAutomationRoutesForBlock =
        hasPublishedMIDICCAutomationRoutes.load(
            std::memory_order_acquire);
    const ScopedTrackRealtimeReader midiAutomationReadGuard(
        realtimeAuxAudioReaders,
        hasMIDIAutomationRoutesForBlock);
    const auto* const midiAutomationRoutesForBlock =
        hasMIDIAutomationRoutesForBlock
            ? midiCCAutomationSnapshotForAudio.load(
                std::memory_order_seq_cst)
            : nullptr;
    if (!suppressNotes) applyMIDIAutomationToBuffer(
        destination,
        blockTimeSeconds,
        numSamples,
        sampleRate,
        midiAutomationRoutesForBlock);

    auto* launcherOwner = launcherMIDIMergerForAudio.load(std::memory_order_acquire);
    if (launcherOwner && !launcherOwner->initialise(activeMIDINotes, observedOrdinaryPedals)) { launcherMIDIOverflow.store(true); launcherOwner = nullptr; }
    if (launcherOwner)
    {
        launcherBlockSeconds = blockTimeSeconds; launcherBlockRate = sampleRate;
        launcherOwner->merge(destination, includeLiveInput ? launcherMIDI : nullptr, launcherEpoch,
            suppressNotes || recoverInput || (requestedReset && launcherOwner->hasLauncher()));
        launcherMIDIHasOwnership.store(launcherOwner->hasLauncher(), std::memory_order_release);
        if (launcherOwner->didOverflow()) { launcherMIDIOverflow.store(true); midiQueueOverflowCount.fetch_add(1); }
    }
    else for (const auto metadata : destination)
    {
        if (metadata.numBytes == 0 || (metadata.data[0] & 0xf0) != 0xb0) continue;
        const auto message = metadata.getMessage(); const int channel = message.getChannel() - 1;
        if (channel >= 0 && message.isController())
        {
            if (message.getControllerNumber() == 64 || message.getControllerNumber() == 66)
                observedOrdinaryPedals[static_cast<size_t>(channel)][message.getControllerNumber() == 64 ? 0 : 1] = message.getControllerValue();
            if (message.getControllerNumber() == 121) observedOrdinaryPedals[static_cast<size_t>(channel)] = {};
        }
    }
    lastBuiltMidiEventCount.store(destination.getNumEvents(), std::memory_order_relaxed);
    int prevMax = maxBuiltMidiEventCount.load(std::memory_order_relaxed);
    while (destination.getNumEvents() > prevMax
           && !maxBuiltMidiEventCount.compare_exchange_weak(prevMax, destination.getNumEvents(),
                                                            std::memory_order_relaxed))
    {
    }

    for (const auto metadata : destination)
        if (metadata.numBytes > 0 && metadata.data[0] < 0xf0) markActiveMIDINoteState(metadata.getMessage());
    if (launcherOwner) for (int i = 0; i < launcherOwner->changedSize(); ++i)
    {
        const int key = launcherOwner->changedKey(i), channel = key / 128, note = key % 128;
        const auto count = launcherOwner->total(channel, note);
        activeMIDINotes[static_cast<size_t>(channel)][static_cast<size_t>(note)] = count;
        midiNoteCurrentlyActive[static_cast<size_t>(channel)][static_cast<size_t>(note)].store(count > 0, std::memory_order_relaxed);
    }
}

bool TrackProcessor::needsProcessing(double blockTimeSeconds, int numSamples,
                                     double sampleRate, bool playing) const
{
    if (realtimeFXTailActive.load(std::memory_order_acquire)
        || realtimeFXTailResetPending.load(std::memory_order_acquire))
    {
        return true;
    }

    const ScopedTrackRealtimeReader graphReadGuard(
        realtimeGraphAudioReaders);
    const auto* const graph =
        realtimeGraphSnapshotForAudio.load(
            std::memory_order_seq_cst);
    const auto* const trackFXSnapshot =
        graph != nullptr ? &graph->trackFX : nullptr;
    const auto* const inputFXSnapshot =
        graph != nullptr ? &graph->inputFX : nullptr;

    if (hasInternalAuditionSourceActive(trackFXSnapshot)
        || hasInternalAuditionSourceActive(inputFXSnapshot))
        return true;

    // Instrument tracks must always be processed so they can respond to
    // live MIDI input and produce sustain / reverb tails after note-off.
    if (trackType.load(std::memory_order_acquire) == TrackType::Instrument)
    {
        if (graph != nullptr && graph->instrument != nullptr)
            return true;

        if (trackFXSnapshot)
        {
            for (const auto& plugin : *trackFXSnapshot)
            {
                if (isBuiltInInstrumentProcessor(plugin.get()))
                    return true;
            }
        }

        if (hasActiveFallbackInstrumentVoices()
            || fallbackInstrumentResetRequested.load(std::memory_order_acquire))
            return true;
    }

    if (hasQueuedMIDI())
        return true;

    if (playing
        && hasScheduledMIDIClipsForAudio.load(
            std::memory_order_acquire))
    {
        const ScopedTrackRealtimeReader scheduledMIDIReadGuard(
            scheduledMIDIAudioReaders);
        const auto* const scheduledClips =
            scheduledMIDIClipsForAudio.load(
                std::memory_order_seq_cst);
        if (scheduledClips != nullptr
            && scheduledMIDIChaseRequested.load(
                std::memory_order_acquire))
        {
            return true;
        }

        if (hasScheduledMIDIInBlock(
                blockTimeSeconds,
                numSamples,
                sampleRate,
                scheduledClips))
        {
            return true;
        }
    }

    if (playing && hasMIDIAutomation())
        return true;

    return false;
}

void TrackProcessor::queueAllNotesOff(bool requestChase)
{
    midiInputEpoch.fetch_add(1, std::memory_order_acq_rel);
    if (requestChase)
        requestMIDIChase();
    fallbackInstrumentResetRequested.store(true, std::memory_order_release);
    allNotesOffRequested.store(
        true, std::memory_order_release);
}

std::vector<juce::String> TrackProcessor::getSidechainSourceSnapshot() const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    std::vector<juce::String> sourceIds;
    if (graph == nullptr)
        return sourceIds;

    sourceIds.reserve(graph->sidechainSources.size());
    for (const auto& entry : graph->sidechainSources)
    {
        if (entry.second.isNotEmpty())
            sourceIds.push_back(entry.second);
    }
    return sourceIds;
}

std::vector<TrackProcessor::RealtimeSendInfo> TrackProcessor::getRealtimeSendSnapshot() const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    std::vector<RealtimeSendInfo> snapshot;
    if (graph == nullptr)
        return snapshot;

    snapshot.reserve(graph->sends.size());
    for (const auto& send : graph->sends)
    {
        RealtimeSendInfo info;
        info.destTrackId = send.destTrackId;
        info.level = send.level;
        info.pan = send.pan;
        const float phaseMultiplier = send.phaseInvert ? -1.0f : 1.0f;
        const float panAngle =
            (send.pan + 1.0f) * juce::MathConstants<float>::pi / 4.0f;
        info.leftGain =
            std::cos(panAngle) * send.level * phaseMultiplier;
        info.rightGain =
            std::sin(panAngle) * send.level * phaseMultiplier;
        info.enabled = send.enabled;
        info.preFader = send.preFader;
        info.phaseInvert = send.phaseInvert;
        info.sourceChannel = send.sourceChannel;
        info.automation = send.automation;
        snapshot.push_back(std::move(info));
    }
    return snapshot;
}

void TrackProcessor::setInputFXPrecisionOverride(int index, bool forceFloat)
{
    const juce::ScopedLock callbackGuard(getCallbackLock());
    if (index < 0 || index >= static_cast<int>(inputFXPlugins.size()))
        return;

    inputFXForceFloatOverrides[index] = forceFloat;
    if (auto* plugin = inputFXPlugins[static_cast<size_t>(index)].get())
    {
        double sr = getSampleRate() > 0 ? getSampleRate() : 44100.0;
        int bs = getSafeHostedPluginBlockSize(getBlockSize(), plugin);
        preparePluginPreservingLayout(plugin, sr, bs,
                                      resolvePluginPrecisionMode(processingPrecisionMode, forceFloat),
                                      inputChannelCount.load(std::memory_order_acquire));
    }
    publishRealtimeStateSnapshots();
}

void TrackProcessor::setTrackFXPrecisionOverride(int index, bool forceFloat)
{
    const juce::ScopedLock callbackGuard(getCallbackLock());
    if (index < 0 || index >= static_cast<int>(trackFXPlugins.size()))
        return;

    trackFXForceFloatOverrides[index] = forceFloat;
    if (auto* plugin = trackFXPlugins[static_cast<size_t>(index)].get())
    {
        double sr = getSampleRate() > 0 ? getSampleRate() : 44100.0;
        int bs = getSafeHostedPluginBlockSize(getBlockSize(), plugin);
        preparePluginPreservingLayout(plugin, sr, bs,
                                      resolvePluginPrecisionMode(processingPrecisionMode, forceFloat),
                                      inputChannelCount.load(std::memory_order_acquire));
    }
    publishRealtimeStateSnapshots();
}

void TrackProcessor::setInstrumentPrecisionOverride(bool forceFloat)
{
    const juce::ScopedLock callbackGuard(getCallbackLock());
    instrumentForceFloatOverride.store(forceFloat, std::memory_order_release);
    if (instrumentPlugin)
    {
        double sr = getSampleRate() > 0 ? getSampleRate() : 44100.0;
        int bs = getSafeHostedPluginBlockSize(getBlockSize());
        preparePluginPreservingLayout(instrumentPlugin.get(), sr, bs,
                                      resolvePluginPrecisionMode(processingPrecisionMode, forceFloat));
    }
}

bool TrackProcessor::getInputFXPrecisionOverride(int index) const
{
    auto it = inputFXForceFloatOverrides.find(index);
    return it != inputFXForceFloatOverrides.end() && it->second;
}

bool TrackProcessor::getTrackFXPrecisionOverride(int index) const
{
    auto it = trackFXForceFloatOverrides.find(index);
    return it != trackFXForceFloatOverrides.end() && it->second;
}

bool TrackProcessor::getInputFXBypassed(int index) const
{
    auto it = inputFXBypassedState.find(index);
    return it != inputFXBypassedState.end() && it->second;
}

bool TrackProcessor::getTrackFXBypassed(int index) const
{
    auto it = trackFXBypassedState.find(index);
    return it != trackFXBypassedState.end() && it->second;
}

void TrackProcessor::setProcessingPrecisionMode(ProcessingPrecisionMode mode)
{
    const juce::ScopedLock processorCallbackGuard(getCallbackLock());
    if (processingPrecisionMode == mode)
        return;

    processingPrecisionMode = mode;

    double sr = getSampleRate() > 0 ? getSampleRate() : 44100.0;
    const int bs = getBlockSize();

    for (int index = 0; index < static_cast<int>(inputFXPlugins.size()); ++index)
        if (auto* plugin = inputFXPlugins[static_cast<size_t>(index)].get())
            preparePluginPreservingLayout(plugin, sr, bs,
                                          resolvePluginPrecisionMode(processingPrecisionMode,
                                                                     getInputFXPrecisionOverride(index)),
                                          inputChannelCount.load(std::memory_order_acquire));

    for (int index = 0; index < static_cast<int>(trackFXPlugins.size()); ++index)
        if (auto* plugin = trackFXPlugins[static_cast<size_t>(index)].get())
            preparePluginPreservingLayout(plugin, sr, bs,
                                          resolvePluginPrecisionMode(processingPrecisionMode,
                                                                     getTrackFXPrecisionOverride(index)),
                                          inputChannelCount.load(std::memory_order_acquire));

    if (instrumentPlugin)
        preparePluginPreservingLayout(instrumentPlugin.get(), sr, bs,
                                      resolvePluginPrecisionMode(processingPrecisionMode,
                                                                 instrumentForceFloatOverride.load(std::memory_order_acquire)));
}

//==============================================================================
// Plugin Delay Compensation (PDC)

int TrackProcessor::getChainLatency() const
{
    if (isFreezePlayback()) return 0;

    juce::int64 totalLatency = 0;
    const auto addProcessorLatency = [&totalLatency] (const juce::AudioProcessor* processor)
    {
        if (processor != nullptr)
            totalLatency += juce::jmax(0, processor->getLatencySamples());
    };

    for (int index = 0; index < static_cast<int>(inputFXPlugins.size()); ++index)
    {
        const auto& plugin = inputFXPlugins[static_cast<size_t>(index)];
        if (plugin)
            addProcessorLatency(plugin.get());
    }
    addProcessorLatency(instrumentPlugin.get());
    for (int index = 0; index < static_cast<int>(trackFXPlugins.size()); ++index)
    {
        const auto& plugin = trackFXPlugins[static_cast<size_t>(index)];
        if (plugin)
            addProcessorLatency(plugin.get());
    }
    return static_cast<int>(std::min<juce::int64>(totalLatency,
                                                    std::numeric_limits<int>::max()));
}

void TrackProcessor::setPDCDelay(int delaySamples)
{
    const int safeDelaySamples =
        juce::jmax(0, delaySamples);
    if (pdcDelaySamples.exchange(
            safeDelaySamples,
            std::memory_order_acq_rel)
        != safeDelaySamples)
    {
        pdcDelayDirty.store(
            true, std::memory_order_release);
    }
}

void TrackProcessor::resetPDCDelayState()
{
    pdcDelayLine.reset();
    pdcCurrentDelaySamples =
        juce::jlimit(
            0,
            pdcDelayLine
                .getMaximumDelayInSamples(),
            pdcDelaySamples.load(
                std::memory_order_relaxed));
    pdcTargetDelaySamples =
        pdcCurrentDelaySamples;
    pdcPendingDelaySamples =
        pdcCurrentDelaySamples;
    pdcTransitionSamplesRemaining = 0;
    pdcDelayLine.setDelay(
        static_cast<float>(
            pdcCurrentDelaySamples));
    pdcDelayDirty.store(false, std::memory_order_release);
}

void TrackProcessor::resetOfflineRenderState()
{
    assistedStrip.reset();
    assistedNextTime = -1.;
    // Every fresh offline pass must reconstruct notes/controllers at its start.
    queueAllNotesOff(true);
    resetPDCDelayState();
    channelStripEQ.reset();
    dcFilterStateL = 0.0f;
    dcFilterStateR = 0.0f;
    dcPrevInputL = 0.0f;
    dcPrevInputR = 0.0f;
    clearFallbackInstrumentState();
    for (auto& channelNotes : activeMIDINotes)
        channelNotes.fill(false);
    fallbackInstrumentResetRequested.store(false, std::memory_order_release);
    preFaderBuffer.clear();
    automationGainBuffer.clear();
    realtimeFallbackBuffer.clear();

    // State/preset restoration can change a parameter without changing its
    // automation lane value. Force the first block of every offline pass to
    // re-apply that value instead of trusting a cache from realtime/pass 1.
    invalidatePluginAutomationCache();
}

void TrackProcessor::invalidatePluginAutomationCache() noexcept
{
    if (!hasPublishedPluginAutomationRoutes.load(std::memory_order_acquire))
        return;

    auto snapshot = std::atomic_load_explicit(&pluginAutomationSnapshot, std::memory_order_acquire);
    if (snapshot)
        for (const auto& route : *snapshot)
            if (route)
                route->lastAppliedValue.store(std::numeric_limits<float>::quiet_NaN(),
                                              std::memory_order_relaxed);
}

void TrackProcessor::setChannelStripEQParam(int paramIndex, float value)
{
    if (paramIndex < 0
        || paramIndex >= channelStripEQBandCount * channelStripEQValuesPerBand)
        return;

    const int surfaceBand = paramIndex / channelStripEQValuesPerBand;
    const int field = paramIndex % channelStripEQValuesPerBand;
    // The compact strip exposes HPF, four bells, and LPF. Map those onto the
    // first six OpenStudioEQ bands while setting the two edge filter types explicitly.
    auto& band = channelStripEQ.bands[static_cast<size_t>(surfaceBand)];
    if (surfaceBand == 0)
        band.type.store(static_cast<float>(OpenStudioEQ::FilterType::LowCut),
                        std::memory_order_relaxed);
    else if (surfaceBand == channelStripEQBandCount - 1)
        band.type.store(static_cast<float>(OpenStudioEQ::FilterType::HighCut),
                        std::memory_order_relaxed);
    else
        band.type.store(static_cast<float>(OpenStudioEQ::FilterType::Bell),
                        std::memory_order_relaxed);

    switch (field)
    {
        case 0:
            band.freq.store(juce::jlimit(20.0f, 20000.0f, value),
                            std::memory_order_relaxed);
            break;
        case 1:
            band.gain.store(juce::jlimit(-18.0f, 18.0f, value),
                            std::memory_order_relaxed);
            break;
        case 2:
            band.q.store(juce::jlimit(0.1f, 10.0f, value),
                         std::memory_order_relaxed);
            break;
        case 3:
            band.enabled.store(value >= 0.5f ? 1.0f : 0.0f,
                               std::memory_order_relaxed);
            break;
        default:
            break;
    }
}

float TrackProcessor::getChannelStripEQParam(int paramIndex) const
{
    if (paramIndex < 0
        || paramIndex >= channelStripEQBandCount * channelStripEQValuesPerBand)
        return 0.0f;

    const int surfaceBand = paramIndex / channelStripEQValuesPerBand;
    const int field = paramIndex % channelStripEQValuesPerBand;
    const auto& band =
        channelStripEQ.bands[static_cast<size_t>(surfaceBand)];
    switch (field)
    {
        case 0: return band.freq.load(std::memory_order_relaxed);
        case 1: return band.gain.load(std::memory_order_relaxed);
        case 2: return band.q.load(std::memory_order_relaxed);
        case 3: return band.enabled.load(std::memory_order_relaxed);
        default: return 0.0f;
    }
}

//==============================================================================
// Send Phase Invert

void TrackProcessor::setSendPhaseInvert(int sendIndex, bool invert)
{
    if (sendIndex >= 0 && sendIndex < (int)sends.size())
    {
        sends[sendIndex].phaseInvert = invert;
        publishRealtimeStateSnapshots();
    }
}

bool TrackProcessor::getSendPhaseInvert(int sendIndex) const
{
    const auto graph = std::atomic_load_explicit(
        &realtimeGraphSnapshot, std::memory_order_acquire);
    if (graph != nullptr
        && sendIndex >= 0
        && sendIndex < static_cast<int>(graph->sends.size()))
    {
        return graph->sends[static_cast<size_t>(sendIndex)].phaseInvert;
    }
    return false;
}

//==============================================================================
// Output Channel Routing

void TrackProcessor::setOutputChannels(int startChannel, int numChannels)
{
    outputStartChannel.store(juce::jmax(0, startChannel), std::memory_order_release);
    outputChannelCount.store(juce::jlimit(1, 8, numChannels), std::memory_order_release);
}

//==============================================================================
// Per-track MIDI Output

void TrackProcessor::setMIDIOutputMergeKeys(bool merge) {if(midiOutputDispatcher)midiOutputDispatcher->setMergeKeys(merge);}
bool TrackProcessor::getMIDIOutputMergeKeys() const noexcept {return midiOutputDispatcher&&midiOutputDispatcher->getMergeKeys();}
bool TrackProcessor::isMIDIOutputPolicyPending() const noexcept {return midiOutputDispatcher&&midiOutputDispatcher->isConnected()&&midiOutputDispatcher->mergePending();}

void TrackProcessor::setMIDIOutputDevice(const juce::String& deviceName)
{
    if (midiOutputDispatcher == nullptr
        || deviceName == midiOutputDispatcher->getDeviceName())
        return;

    if (deviceName.isEmpty())
    {
        midiOutputDispatcher->disconnect();
        return;
    }

    if (midiOutputDispatcher->connect(deviceName))
        juce::Logger::writeToLog(
            "TrackProcessor: MIDI output connected: "
            + deviceName);
}

juce::String TrackProcessor::getMIDIOutputDeviceName() const
{
    return midiOutputDispatcher != nullptr
        ? midiOutputDispatcher->getDeviceName()
        : juce::String();
}

bool TrackProcessor::hasMIDIOutputDevice() const noexcept
{
    return midiOutputDispatcher != nullptr
        && midiOutputDispatcher->isConnected();
}

void TrackProcessor::sendMIDIToOutput(const juce::MidiBuffer& buffer, double sampleRate, bool resetMessagesOnly)
{
    if (midiOutputDispatcher == nullptr || buffer.isEmpty())
        return;

    if (sampleRate <= 0.0)
        sampleRate = getSampleRate() > 0.0 ? getSampleRate() : 44100.0;

    midiOutputDispatcher->enqueueBuffer(
        buffer, sampleRate, resetMessagesOnly);
}

// =============================================================================
// ARA Plugin Hosting (Phase 9)
// =============================================================================

bool TrackProcessor::initializeARA(int fxIndex, double sampleRate, int araBlockSize,
                                    std::function<void(bool, bool, const juce::String&)> onComplete)
{
#if OpenStudio_HAS_ARA
    if (fxIndex < 0 || fxIndex >= static_cast<int>(trackFXPlugins.size()))
    {
        updateARAAttemptStatus(fxIndex, true, false, false, "Invalid FX index.");
        if (onComplete) onComplete(false, false, "Invalid FX index.");
        return false;
    }

    auto* plugin = dynamic_cast<juce::AudioPluginInstance*>(trackFXPlugins[static_cast<size_t>(fxIndex)].get());
    if (!plugin)
    {
        juce::Logger::writeToLog("TrackProcessor::initializeARA: Plugin at index "
            + juce::String(fxIndex) + " is not an AudioPluginInstance.");
        updateARAAttemptStatus(fxIndex, true, false, false, "Plugin is not an AudioPluginInstance.");
        if (onComplete) onComplete(false, false, "Plugin is not an AudioPluginInstance.");
        return false;
    }

    updateARAAttemptStatus(fxIndex, false, false, false, {});

    if (araController && araController->isActive())
    {
        if (araFXIndex == fxIndex)
        {
            araFXIndexForRealtime.store(
                araFXIndex,
                std::memory_order_release);
            updateARAAttemptStatus(fxIndex, true, true, true, {});
            if (onComplete) onComplete(true, true, {});
            return true;
        }

        juce::createARAFactoryAsync(*plugin, [this, fxIndex, onComplete] (juce::ARAFactoryWrapper factory)
        {
            if (!factory.get())
            {
                updateARAAttemptStatus(fxIndex, true, false, false, {});
                if (onComplete) onComplete(false, false, {});
                return;
            }

            juce::String errorMessage = "Another ARA plugin is already active on this track.";
            updateARAAttemptStatus(fxIndex, true, true, false, errorMessage);
            if (onComplete) onComplete(false, true, errorMessage);
        });
        return true;
    }

    shutdownARA();

    araController = std::make_unique<ARAHostController>();
    araController->setPlaybackRequestHandlers(araPlaybackRequestHandlers);

    araFXIndex = fxIndex;
    araController->initializeForPlugin(plugin, sampleRate, araBlockSize,
        [this, fxIndex, onComplete] (bool success, bool pluginSupportsARA, const juce::String& errorMessage) {
            if (success)
            {
                araFXIndexForRealtime.store(
                    araFXIndex,
                    std::memory_order_release);
                juce::Logger::writeToLog("TrackProcessor::initializeARA: ARA initialized at FX index "
                    + juce::String(fxIndex));
                updateARAAttemptStatus(fxIndex, true, true, true, {});
            }
            else
            {
                araFXIndexForRealtime.store(
                    -1,
                    std::memory_order_release);
                juce::Logger::writeToLog("TrackProcessor::initializeARA: ARA initialization failed for FX index "
                    + juce::String(fxIndex));
                updateARAAttemptStatus(fxIndex, true, pluginSupportsARA, false, errorMessage);
                araController.reset();
                araFXIndex = -1;
            }
            if (onComplete) onComplete(success, pluginSupportsARA, errorMessage);
        });

    return true;
#else
    juce::ignoreUnused(fxIndex, sampleRate, araBlockSize, onComplete);
    juce::Logger::writeToLog("TrackProcessor::initializeARA: ARA support not compiled in.");
    updateARAAttemptStatus(fxIndex, true, false, false, "ARA support not compiled in.");
    if (onComplete) onComplete(false, false, "ARA support not compiled in.");
    return false;
#endif
}

void TrackProcessor::setARAPlaybackRequestHandlers(ARAHostController::PlaybackRequestHandlers handlers)
{
    araPlaybackRequestHandlers = std::move(handlers);
    if (araController)
        araController->setPlaybackRequestHandlers(araPlaybackRequestHandlers);
}

void TrackProcessor::setCurrentAudioCallbackDebugInfo(const ARAProcessDebugInfo& info)
{
    currentARAProcessDebugInfo = info;
}

void TrackProcessor::noteARATransportPlaybackStateChanged(const juce::String& trackId, bool playing, double positionSeconds,
                                                          bool editorFocusedAtPlayStart)
{
    araDebugTrackId = trackId;
    araTransportPlayingDebugState.store(playing, std::memory_order_release);

    if (!araController || !araController->isActive())
        return;

    araController->updateTransportDebugState(playing, positionSeconds);

    if (playing)
    {
        araEditorFocusedAtPlaybackStart.store(editorFocusedAtPlayStart, std::memory_order_release);
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
        const auto snapshotBeforeStart = araController->getDebugSnapshot();
        const uint64 playbackRun = araPlaybackRunCounter.fetch_add(1, std::memory_order_acq_rel) + 1;
        araStructuredPlaySessionLogged.store(true, std::memory_order_release);
        if (kEnableARADebugDiagnostics)
        {
            logToDisk("ARA session start: trackId=" + trackId
                + " fxIndex=" + juce::String(araFXIndex)
                + " plugin=" + juce::String((araFXIndex >= 0 && araFXIndex < static_cast<int>(trackFXPlugins.size()) && trackFXPlugins[static_cast<size_t>(araFXIndex)] != nullptr)
                    ? trackFXPlugins[static_cast<size_t>(araFXIndex)]->getName() : juce::String("<none>"))
                + " playbackRun=" + juce::String(static_cast<juce::int64>(playbackRun))
                + " positionSeconds=" + juce::String(positionSeconds, 3)
                + " pendingEditSinceLastPlay=" + juce::String(snapshotBeforeStart.hasPendingEditSinceLastPlay ? "true" : "false")
                + " lastEditType=" + snapshotBeforeStart.lastEditType
                + " lastOperation=" + snapshotBeforeStart.lastOperation
                + " lastClipId=" + snapshotBeforeStart.lastClipId
                + " analysisRequested=" + juce::String(snapshotBeforeStart.analysisRequested ? "true" : "false")
                + " analysisStarted=" + juce::String(snapshotBeforeStart.analysisStarted ? "true" : "false")
                + " analysisProgress=" + juce::String(snapshotBeforeStart.analysisProgress, 3)
                + " analysisComplete=" + juce::String(snapshotBeforeStart.analysisComplete ? "true" : "false")
                + " editorFocusedAtPlayStart=" + juce::String(editorFocusedAtPlayStart ? "true" : "false")
                + " sourceCount=" + juce::String(snapshotBeforeStart.sourceCount)
                + " playbackRegionCount=" + juce::String(snapshotBeforeStart.playbackRegionCount)
                + " playbackRendererAttached=" + juce::String(snapshotBeforeStart.playbackRendererAttached ? "true" : "false")
                + " editorRendererAttached=" + juce::String(snapshotBeforeStart.editorRendererAttached ? "true" : "false")
                + " audioSourceSamplesAccessEnabled=" + juce::String(snapshotBeforeStart.audioSourceSamplesAccessEnabled ? "true" : "false"));
        }

#endif
        araController->notePlaybackStart(positionSeconds);
    }
    else
    {
        araEditorFocusedAtPlaybackStart.store(false, std::memory_order_release);
        araController->notePlaybackStop(positionSeconds);
    }
}

float TrackProcessor::getARAAnalysisProgress() const
{
    return araController ? araController->getAnalysisProgress() : 0.0f;
}

bool TrackProcessor::isARAAnalysisComplete() const
{
    return araController ? araController->isAnalysisComplete() : false;
}

ARAHostController::DebugSnapshot TrackProcessor::getARADebugSnapshot() const
{
    return araController ? araController->getDebugSnapshot() : ARAHostController::DebugSnapshot{};
}

juce::String TrackProcessor::getARALastAttemptError() const
{
    const juce::ScopedLock sl(araStatusLock);
    return araLastAttemptError;
}

void TrackProcessor::shutdownARA()
{
    araFXIndexForRealtime.store(
        -1, std::memory_order_release);
#if OpenStudio_HAS_ARA
    if (araController)
    {
        araController->shutdown();
        araController.reset();
        araFXIndex = -1;
    }
#endif
    updateARAAttemptStatus(-1, true, false, false, {});
}

void TrackProcessor::updateARAAttemptStatus(int fxIndex, bool completed, bool wasARAPlugin,
                                            bool succeeded, const juce::String& errorMessage)
{
    araLastAttemptFXIndex.store(fxIndex, std::memory_order_release);
    araLastAttemptComplete.store(completed, std::memory_order_release);
    araLastAttemptWasARAPlugin.store(wasARAPlugin, std::memory_order_release);
    araLastAttemptSucceeded.store(succeeded, std::memory_order_release);
    const juce::ScopedLock sl(araStatusLock);
    araLastAttemptError = errorMessage;
}

#include "TrackProcessorSendAutomation.inc"
