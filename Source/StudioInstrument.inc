#include "StudioPerformance.h"

StudioInstrument::StudioInstrument() = default;
StudioInstrument::~StudioInstrument() = default;

void StudioInstrument::prepare(double sr)
{
    rate = static_cast<float>(juce::jlimit(8000.,768000.,sr));
    if (!bank) bank = std::make_unique<StudioPerformance::Bank>();
    reset();
}
void StudioInstrument::reset() noexcept { if (bank) bank->reset(); }
int StudioInstrument::active() const noexcept { return bank ? bank->active() : 0; }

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
    if (!bank || channels <= 0 || audio.getNumChannels() == 0) return true;
    bank->configure(rate,{mode,colour.load(),vibrato.load(),glide.load(),releaseMs.load(),
                           std::isfinite(outputGain) ? juce::jlimit(-36.f,0.f,outputGain) : -6.f,attackMs.load()});
    auto* samples = audio.getWritePointer(0);
    int cursor = 0;
    for (const auto meta : midi)
    {
        // Long SysEx messages would allocate in MidiMessage's copy constructor.
        if (meta.numBytes < 2 || meta.numBytes > 3 || meta.data[0] >= 0xf0) continue;
        const int frame = juce::jlimit(cursor,audio.getNumSamples(),meta.samplePosition);
        bank->render(samples+cursor,frame-cursor);
        cursor = frame;
        const auto message = meta.getMessage();
        const int channel = message.getChannel()-1;
        if (channel < 0 || channel >= 16) continue;
        telemetry.observe(message);
        if (message.isNoteOn()) bank->noteOn(channel,message.getNoteNumber(),message.getVelocity());
        else if (message.isNoteOff()) bank->noteOff(channel,message.getNoteNumber());
        else if (message.isController()) bank->control(channel,message.getControllerNumber(),message.getControllerValue());
        else if (message.isPitchWheel())
        {
            const int delta = message.getPitchWheelValue()-8192;
            bank->bend(channel,2.f*delta/(delta<0?8192.f:8191.f));
        }
        else if (message.isAftertouch()) bank->touch(channel,message.getNoteNumber(),message.getAfterTouchValue()/127.f);
        else if (message.isChannelPressure()) bank->pressure(channel,message.getChannelPressureValue()/127.f);
    }
    bank->render(samples+cursor,audio.getNumSamples()-cursor);
    if (channels > 1 && audio.getNumChannels() > 1) audio.copyFrom(1,0,audio,0,0,audio.getNumSamples());
    return true;
}
