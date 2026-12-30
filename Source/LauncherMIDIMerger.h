#pragma once
#include <JuceHeader.h>
#include <array>
#include <bitset>

// One callback-owned MIDI 1 key/pedal lease per track. Allocate on the control
// thread before publishing a MIDI route. No channel-wide launcher panic reaches
// the other owner. Shared channel controllers/programs still have MIDI 1 scope.
class LauncherMIDIMerger
{
public:
    using Notes = std::array<std::array<juce::uint32, 128>, 16>;
    using Pedals = std::array<std::array<int, 2>, 16>;
    static constexpr int eventLimit = 8192;
    // Installed once on the control thread; invocation/storage never grows in a callback.
    std::function<juce::MidiMessage(const juce::MidiMessage&, int)> transformLauncher;
    LauncherMIDIMerger() { output.ensureSize(131072); }
    void reset() { ordinary = {}; launcher = {}; deferred = {}; ordinaryPedals = {}; launcherPedals = {}; ownedNotes = ownedPedals = pendingNotes = 0; initialised = false; epoch = 0; }
    bool initialise(const Notes& prior, const Pedals& pedals)
    { if (!initialised) { juce::uint64 total = 0; for (const auto& ch : prior) for (auto n : ch) total += n; if (total > 2048) return false; ordinary = prior; ordinaryPedals = pedals; pendingNotes = static_cast<int>(total); initialised = true; } return true; }
    void merge(juce::MidiBuffer& input, const juce::MidiBuffer* incoming, juce::uint64 revision, bool suppress)
    {
        output.clear(); dirty.reset(); changedCount = 0;
        if (!incoming || epoch != revision || suppress) release(true, -1, 0);
        epoch = revision;
        auto a = input.begin(), aEnd = input.end();
        auto b = incoming ? incoming->begin() : input.end(), bEnd = incoming ? incoming->end() : input.end();
        int count = 0, bytes = 0; overflow = false;
        while (a != aEnd || b != bEnd)
        {
            const bool extra = a == aEnd || (b != bEnd && (*b).samplePosition < (*a).samplePosition);
            const auto metadata = extra ? *b++ : *a++;
            if (extra && suppress) continue;
            bytes += metadata.numBytes + 6;
            if (++count > eventLimit || bytes > 73728) { release(true, -1, metadata.samplePosition); release(false, -1, metadata.samplePosition); overflow = true; break; }
            // System/SysEx has no channel/key ownership. Forward its existing
            // bytes without constructing a heap-owning MidiMessage copy.
            if (!extra && metadata.numBytes > 0 && metadata.data[0] >= 0xf0) { output.addEvent(metadata.data,metadata.numBytes,metadata.samplePosition); continue; }
            auto message = metadata.getMessage();
            if (extra && message.isNoteOn() && transformLauncher) message = transformLauncher(message, metadata.samplePosition);
            accept(message, metadata.samplePosition, extra);
            if (overflow) break;
        }
        input.clear(); input.addEvents(output, 0, -1, 0);
    }
    bool hasLauncher() const { return ownedNotes > 0 || ownedPedals > 0; }
    bool didOverflow() const { return overflow; }
    int changedSize() const { return changedCount; }
    int changedKey(int i) const { return changed[static_cast<size_t>(i)]; }
    juce::uint32 total(int channel, int note) const { return ordinary[static_cast<size_t>(channel)][static_cast<size_t>(note)] + launcher[static_cast<size_t>(channel)][static_cast<size_t>(note)]; }
private:
    Notes ordinary {}, launcher {}, deferred {};
    Pedals ordinaryPedals {}, launcherPedals {};
    juce::MidiBuffer output;
    std::bitset<2048> dirty;
    std::array<int, 2048> changed {};
    int changedCount = 0, ownedNotes = 0, ownedPedals = 0, pendingNotes = 0;
    bool initialised = false, overflow = false;
    juce::uint64 epoch = 0;
    void touch(int ch, int note) { const int key = ch * 128 + note; if (!dirty.test(static_cast<size_t>(key))) { dirty.set(static_cast<size_t>(key)); changed[static_cast<size_t>(changedCount++)] = key; } }
    void pedal(bool extra, int ch, int index, int value, int sample)
    {
        auto& own = (extra ? launcherPedals : ordinaryPedals)[static_cast<size_t>(ch)][static_cast<size_t>(index)];
        const auto other = (extra ? ordinaryPedals : launcherPedals)[static_cast<size_t>(ch)][static_cast<size_t>(index)];
        if (extra) ownedPedals += (value >= 64 ? 1 : 0) - (own >= 64 ? 1 : 0);
        own = value; output.addEvent(juce::MidiMessage::controllerEvent(ch + 1, index == 0 ? 64 : 66, juce::jmax(own, other)), sample);
    }
    void release(bool extra, int channel, int sample)
    {
        auto& own = extra ? launcher : ordinary; const auto& other = extra ? ordinary : launcher;
        auto& pedals = extra ? launcherPedals : ordinaryPedals;
        for (int ch = 0; ch < 16; ++ch) if (channel < 0 || ch == channel)
        {
            for (int note = 0; note < 128; ++note) if (own[static_cast<size_t>(ch)][static_cast<size_t>(note)])
            {
                const auto count = own[static_cast<size_t>(ch)][static_cast<size_t>(note)];
                if (extra) ownedNotes -= static_cast<int>(count);
                own[static_cast<size_t>(ch)][static_cast<size_t>(note)] = 0; touch(ch, note);
                if (other[static_cast<size_t>(ch)][static_cast<size_t>(note)]) deferred[static_cast<size_t>(ch)][static_cast<size_t>(note)] += count;
                else { const auto releases = count + deferred[static_cast<size_t>(ch)][static_cast<size_t>(note)];
                    for (juce::uint32 n=0;n<releases;++n) output.addEvent(juce::MidiMessage::noteOff(ch+1,note),sample);
                    pendingNotes -= static_cast<int>(releases); deferred[static_cast<size_t>(ch)][static_cast<size_t>(note)] = 0; }
            }
            for (int p = 0; p < 2; ++p) if (pedals[static_cast<size_t>(ch)][static_cast<size_t>(p)]) pedal(extra, ch, p, 0, sample);
        }
    }
    void accept(const juce::MidiMessage& message, int sample, bool extra)
    {
        const int ch = message.getChannel() - 1; if (ch < 0 || ch >= 16) { if (!extra) output.addEvent(message, sample); return; }
        auto& own = extra ? launcher : ordinary; const auto& other = extra ? ordinary : launcher;
        if (message.isNoteOn() || message.isNoteOff())
        {
            const auto note = message.getNoteNumber(); auto& count = own[static_cast<size_t>(ch)][static_cast<size_t>(note)]; touch(ch, note);
            if (message.isNoteOn()) { if (pendingNotes >= 2048) { release(true,-1,sample); release(false,-1,sample); overflow=true; return; } ++count; ++pendingNotes; if (extra) ++ownedNotes; output.addEvent(message,sample); }
            else { const bool had = count > 0; if (!had && other[static_cast<size_t>(ch)][static_cast<size_t>(note)]) return;
                if (had) { --count; if (extra) --ownedNotes; }
                auto& waiting = deferred[static_cast<size_t>(ch)][static_cast<size_t>(note)];
                if (had && (other[static_cast<size_t>(ch)][static_cast<size_t>(note)] || (waiting && count))) ++waiting;
                else if (!extra || had) { output.addEvent(message,sample); if (had) --pendingNotes;
                    if (!count && !other[static_cast<size_t>(ch)][static_cast<size_t>(note)]) { for(juce::uint32 n=0;n<waiting;++n)output.addEvent(juce::MidiMessage::noteOff(ch+1,note),sample); pendingNotes-=static_cast<int>(waiting);waiting=0; } }
            }
            return;
        }
        if (message.isController())
        {
            const int cc = message.getControllerNumber();
            if (cc == 64 || cc == 66) { pedal(extra, ch, cc == 64 ? 0 : 1, message.getControllerValue(), sample); return; }
            if (cc == 120 || cc == 123 || cc == 121) {
                const auto& otherPedals = extra ? ordinaryPedals : launcherPedals;
                const bool protectedOwner = otherPedals[static_cast<size_t>(ch)][0] >= 64 || otherPedals[static_cast<size_t>(ch)][1] >= 64
                    || std::any_of(other[static_cast<size_t>(ch)].begin(), other[static_cast<size_t>(ch)].end(), [](auto n){return n>0;});
                // Reset All Controllers releases the owner's pedals, not its keys.
                if (cc == 121) { auto& ownPedals = extra ? launcherPedals : ordinaryPedals;
                    for (int p=0;p<2;++p) if (ownPedals[static_cast<size_t>(ch)][static_cast<size_t>(p)]) pedal(extra,ch,p,0,sample);
                } else release(extra, ch, sample);
                if (!protectedOwner) output.addEvent(message,sample); return;
            }
        }
        output.addEvent(message, sample);
    }
};
