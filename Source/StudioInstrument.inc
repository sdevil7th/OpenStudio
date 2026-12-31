#include "StudioPerformance.h"
#include "StudioMidiRouting.h"

struct StudioInstrument::State
{
    StudioPerformance::Bank bank;
    StudioMidiRouting<StudioPerformance::Bank> midi {bank};
};

StudioInstrument::StudioInstrument() = default;
StudioInstrument::~StudioInstrument() = default;

void StudioInstrument::prepare(double sr)
{
    rate = static_cast<float>(juce::jlimit(8000.,768000.,sr));
    if (!state) state = std::make_unique<State>();
    reset();
}
void StudioInstrument::reset() noexcept
{
    if (state) { state->bank.reset(); state->midi.reset(); }
}
int StudioInstrument::active() const noexcept { return state ? state->bank.active() : 0; }

void StudioInstrument::save(juce::MemoryBlock& bytes) const
{
    if (!model.load()) return;
    auto tree = juce::ValueTree::readFromData(bytes.getData(),bytes.getSize());
    tree.setProperty("studioModel",model.load(),nullptr);
    tree.setProperty("studioColour",colour.load(),nullptr);
    tree.setProperty("studioVibrato",vibrato.load(),nullptr);
    if (model.load() >= 16) tree.setProperty("studioAttack",attackMs.load(),nullptr);
    tree.setProperty("studioGlide",glide.load(),nullptr);
    tree.setProperty("studioRelease",releaseMs.load(),nullptr);
    juce::MemoryOutputStream stream(bytes,false);
    tree.writeToStream(stream);
}

bool StudioInstrument::load(const juce::ValueTree& tree,int minimum,int maximum,int extra,int other)
{
    const auto bounded = [&](const char* id,float initial,float low,float high)
    {
        const auto value = static_cast<float>(tree.getProperty(id,initial));
        return std::isfinite(value) ? juce::jlimit(low,high,value) : initial;
    };
    const int next = static_cast<int>(tree.getProperty("studioModel",0));
    const int selected = (next >= minimum && next <= maximum) || next == extra || next == other
        || (minimum == 1 && next >= 16 && next <= 18) ? next : 0;
    colour = bounded("studioColour",.5f,0,1);
    vibrato = bounded("studioVibrato",0,0,1);
    glide = bounded("studioGlide",0,0,400);
    releaseMs = bounded("studioRelease",150,20,selected>=16?10000:1800);
    attackMs = bounded("studioAttack",900,10,8000);
    return model.exchange(selected) != selected;
}

bool StudioInstrument::process(juce::AudioBuffer<float>& audio,const juce::MidiBuffer& midi,
                               int channels,float outputGain,BuiltInInstrumentPerformance& telemetry) noexcept
{
    const int mode = model.load();
    if (!mode) return false;
    audio.clear();
    if (!state || channels <= 0 || audio.getNumChannels() == 0) return true;
    auto& bank = state->bank;
    bank.configure(rate,{mode,colour.load(),vibrato.load(),glide.load(),releaseMs.load(),
                         std::isfinite(outputGain) ? juce::jlimit(-36.f,0.f,outputGain) : -6.f,attackMs.load()});
    auto* samples = audio.getWritePointer(0);
    auto* right = channels>1 && audio.getNumChannels()>1 ? audio.getWritePointer(1) : nullptr;
    int cursor = 0;
    for (const auto meta : midi)
    {
        // Long SysEx messages would allocate in MidiMessage's copy constructor.
        if (meta.numBytes < 2 || meta.numBytes > 3) continue;
        const int status = meta.data[0], type = status >> 4;
        if (type < 8 || type == 12 || type == 15 || meta.numBytes != (type == 13 ? 2 : 3)) continue;
        const int a = meta.data[1], b = meta.numBytes == 3 ? meta.data[2] : 0;
        if (a > 127 || b > 127) continue;
        const int frame = juce::jlimit(cursor,audio.getNumSamples(),meta.samplePosition);
        bank.render(samples+cursor,frame-cursor,right ? right+cursor : nullptr);
        cursor = frame;
        const unsigned cleared = state->midi.message(status,a,b);
        if (cleared)
            for (int ch=0; ch<16; ++ch)
                if (cleared & (1u << ch)) telemetry.observe(juce::MidiMessage::allSoundOff(ch+1));
        telemetry.observe(meta.getMessage());
    }
    bank.render(samples+cursor,audio.getNumSamples()-cursor,right ? right+cursor : nullptr);
    return true;
}
