#include "FXRack.h"
#include "BuiltInEffects2.h"
#include "BuiltInUtilityEffects.h"
#include <map>
#include <set>
#include <cmath>
#include <stdexcept>

namespace {
constexpr int maxNodes=32, maxDevices=16, maxDepth=4, maxBlock=32768, maxEvents=4096, maxLatency=65536;
struct Control { juce::String id; std::atomic<float>* value; float low, high; };
struct Device { std::unique_ptr<juce::AudioProcessor> processor; std::vector<Control> controls; bool instrument=false; };
Device device(const juce::String& name) {
    Device d;
    const auto add=[&](const char* id,std::atomic<float>& value,float lo,float hi){d.controls.push_back({id,&value,lo,hi});};
    if(name=="OpenStudio Gain Phase") {auto p=std::make_unique<OpenStudioUtilityEffect>(OpenStudioUtilityEffect::Kind::GainPhase);add("gain",p->values[0],-60,24);add("delayL",p->values[3],0,2048);add("delayR",p->values[4],0,2048);d.processor=std::move(p);}
    else if(name=="OpenStudio Graphic EQ") {auto p=std::make_unique<OpenStudioUtilityEffect>(OpenStudioUtilityEffect::Kind::GraphicEQ);for(int i=0;i<10;++i){const auto id="geq"+juce::String(i);d.controls.push_back({id,&p->values[static_cast<size_t>(i)],-12,12});}add("outputGain",p->values[10],-24,12);d.processor=std::move(p);}
    else if(name=="OpenStudio Reverb") {auto p=std::make_unique<OpenStudioReverb>();add("roomSize",p->roomSize,0,1);add("damping",p->damping,0,1);add("wetLevel",p->wetLevel,0,1);add("dryLevel",p->dryLevel,0,1);add("width",p->width,0,1);d.processor=std::move(p);}
    else if(name=="OpenStudio Saturator") {auto p=std::make_unique<OpenStudioSaturator>();add("drive",p->drive,0,30);add("mix",p->mix,0,1);add("toneFreq",p->toneFreq,200,20000);add("outputGain",p->outputGain,-12,0);d.processor=std::move(p);}
    else if(name=="OpenStudio Compressor") {auto p=std::make_unique<OpenStudioCompressor>(true);add("threshold",p->threshold,-60,0);add("ratio",p->ratio,1,20);add("attack",p->attack,.1f,100);add("release",p->release,10,2000);add("makeupGain",p->makeupGain,0,36);add("mix",p->mix,0,1);d.processor=std::move(p);}
    else if(name=="OpenStudio Delay") {auto p=std::make_unique<OpenStudioDelay>();add("delayTimeL",p->delayTimeL,1,2000);add("delayTimeR",p->delayTimeR,1,2000);add("feedback",p->feedback,0,.95f);add("mix",p->mix,0,1);d.processor=std::move(p);}
    else if(name=="OpenStudio Chorus") {auto p=std::make_unique<OpenStudioChorus>();add("rate",p->rate,.01f,20);add("depth",p->depth,0,1);add("mix",p->mix,0,1);d.processor=std::move(p);}
    else if(name=="OpenStudio Basic Synth") {auto p=std::make_unique<OpenStudioBasicSynthInstrument>();add("brightness",p->brightness,0,1);add("filterCutoff",p->filterCutoff,20,20000);add("filterQ",p->filterQ,.1f,10);add("attackMs",p->attackMs,1,2000);add("releaseMs",p->releaseMs,10,5000);add("outputGain",p->outputGain,-36,0);d.processor=std::move(p);d.instrument=true;}
    else if(name=="OpenStudio Piano") {auto p=std::make_unique<OpenStudioPianoInstrument>();add("tone",p->tone,0,1);add("body",p->body,0,1);add("releaseMs",p->releaseMs,80,5000);add("outputGain",p->outputGain,-36,0);d.processor=std::move(p);d.instrument=true;}
    else if(name=="OpenStudio Drums") {auto p=std::make_unique<OpenStudioDrumInstrument>();add("tuning",p->tuning,-12,12);add("ambience",p->ambience,0,1);add("punch",p->punch,0,1);add("outputGain",p->outputGain,-36,0);d.processor=std::move(p);d.instrument=true;}
    if(!d.processor)throw std::runtime_error("Unsupported rack device");
    return d;
}
bool finite(const juce::var& v,double lo,double hi) {return (v.isInt()||v.isInt64()||v.isDouble())&&std::isfinite(static_cast<double>(v))&&static_cast<double>(v)>=lo&&static_cast<double>(v)<=hi;}
int integer(const juce::var& v,int lo,int hi) {if(!finite(v,lo,hi)||std::floor(static_cast<double>(v))!=static_cast<double>(v))throw std::runtime_error("Invalid rack integer");return static_cast<int>(v);}
float scalar(const juce::var& v,float lo,float hi){if(!finite(v,lo,hi))throw std::runtime_error("Invalid rack value");return static_cast<float>(static_cast<double>(v));}
void text(const juce::var& v,int maximum){if(!v.isString()||v.toString().trim().isEmpty()||v.toString().length()>maximum)throw std::runtime_error("Invalid rack label");}
struct Delay {
    juce::AudioBuffer<float> memory;int length=0,cursor=0;
    void prepare(int samples){length=samples;cursor=0;memory.setSize(2,samples+1);memory.clear();}
    void reset(){cursor=0;memory.clear();}
    void process(juce::AudioBuffer<float>& audio,int count){if(!length)return;for(int i=0;i<count;++i){for(int ch=0;ch<2;++ch){const float value=memory.getSample(ch,cursor);memory.setSample(ch,cursor,audio.getSample(ch,i));audio.setSample(ch,i,value);}if(++cursor==length)cursor=0;}}
};
struct Node {
    juce::String id;int kind=0,keyLow=0,keyHigh=127,velocityLow=1,velocityHigh=127,channel=0,latency=0;bool bypass=false;
    std::atomic<float> gain {0},pan {0};float lastL=1,lastR=1;
    Device leaf;std::vector<std::unique_ptr<Node>> children;
    juce::AudioBuffer<float> audio;juce::MidiBuffer midi;Delay align,dry;
    // Exact FIFO membership for overlapping same-key note-ons, including rejected
    // notes. A split must release only the voices it actually accepted.
    struct Held {std::array<bool,16> accepted{};int read=0,size=0;};
    std::array<std::array<Held,128>,16> held;
    bool midiOverflow=false;
    void filter(const juce::MidiBuffer& input){midi.clear();for(const auto metadata:input){const auto message=metadata.getMessage();bool accept=true;const int ch=message.getChannel();
        if(ch>0&&channel&&ch!=channel)continue;
        if(message.isNoteOn()){auto& h=held[static_cast<size_t>(ch-1)][static_cast<size_t>(message.getNoteNumber())];accept=message.getNoteNumber()>=keyLow&&message.getNoteNumber()<=keyHigh&&message.getVelocity()>=velocityLow&&message.getVelocity()<=velocityHigh;if(h.size==16){midiOverflow=true;continue;}h.accepted[static_cast<size_t>((h.read+h.size)%16)]=accept;++h.size;}
        else if(message.isNoteOff()){auto& h=held[static_cast<size_t>(ch-1)][static_cast<size_t>(message.getNoteNumber())];accept=h.size>0&&h.accepted[static_cast<size_t>(h.read)];if(h.size){h.read=(h.read+1)%16;--h.size;}}
        else if(message.isAftertouch())accept=message.getNoteNumber()>=keyLow&&message.getNoteNumber()<=keyHigh;
        else if(message.isAllNotesOff()||message.isAllSoundOff())held[static_cast<size_t>(ch-1)]={};
        if(accept)midi.addEvent(message,metadata.samplePosition);
    }if(midiOverflow){midi.clear();for(auto& h:held)h={};for(int ch=1;ch<=16;++ch)midi.addEvent(juce::MidiMessage::allSoundOff(ch),0);midiOverflow=false;}}
    double tailSeconds()const{if(leaf.processor)return leaf.processor->getTailLengthSeconds();double value=0;for(const auto& child:children)value=kind==1?value+child->tailSeconds():juce::jmax(value,child->tailSeconds());return value;}
    void reset(){for(auto& h:held)h={};dry.reset();align.reset();midi.clear();midiOverflow=false;if(leaf.processor)leaf.processor->reset();for(auto& child:children)child->reset();lastL=lastR=juce::Decibels::decibelsToGain(gain.load());}
    void process(juce::AudioBuffer<float>& input,const juce::MidiBuffer& events,int count){
        audio.setSize(2,count,false,false,true);for(int ch=0;ch<2;++ch)audio.copyFrom(ch,0,input,ch,0,count);filter(events);
        if(bypass){if(leaf.instrument)audio.clear();else dry.process(audio,count);}
        else if(kind==0){if(leaf.instrument)audio.clear();leaf.processor->processBlock(audio,midi);}
        else if(kind==1){for(auto& child:children){child->process(audio,midi,count);for(int ch=0;ch<2;++ch)audio.copyFrom(ch,0,child->audio,ch,0,count);}}
        else {for(auto& child:children)child->process(audio,midi,count);audio.clear();for(auto& child:children){child->align.process(child->audio,count);for(int ch=0;ch<2;++ch)audio.addFrom(ch,0,child->audio,ch,0,count);}}
        const float level=juce::Decibels::decibelsToGain(gain.load()),balance=pan.load();const float left=level*juce::jmin(1.0f,1-balance),right=level*juce::jmin(1.0f,1+balance);
        audio.applyGainRamp(0,0,count,lastL,left);audio.applyGainRamp(1,0,count,lastR,right);lastL=left;lastR=right;
    }
};
struct Mapping {std::atomic<float>* target=nullptr;int macro=0;float low=0,high=1,curve=1;};
juce::var blank(){return juce::JSON::parse(R"({"version":1,"name":"FX Rack","root":{"id":"root","name":"Serial","kind":"serial","gainDb":0,"pan":0,"bypass":false,"keyLow":0,"keyHigh":127,"velocityLow":1,"velocityHigh":127,"channel":0,"children":[]},"macros":[{"name":"Macro 1","value":0},{"name":"Macro 2","value":0},{"name":"Macro 3","value":0},{"name":"Macro 4","value":0},{"name":"Macro 5","value":0},{"name":"Macro 6","value":0},{"name":"Macro 7","value":0},{"name":"Macro 8","value":0}],"mappings":[]})");}
}
struct OpenStudioFXRack::Graph {
    std::unique_ptr<Node> root;std::map<juce::String,Node*> nodes;std::vector<Mapping> mappings;juce::MidiBuffer panic;int devices=0;bool instrument=false;double tail=0;
    std::unique_ptr<Node> build(const juce::var& value,int depth,int block,double sampleRate,juce::AudioPlayHead* playhead){
        if(depth>maxDepth||nodes.size()>=maxNodes||!value.isObject())throw std::runtime_error("Rack depth/node limit");
        auto n=std::make_unique<Node>();text(value["id"],128);text(value["name"],80);n->id=value["id"].toString();if(nodes.count(n->id))throw std::runtime_error("Duplicate/cyclic rack identity");nodes[n->id]=n.get();
        n->gain.store(scalar(value["gainDb"],-60,12));n->pan.store(scalar(value["pan"],-1,1));if(!value["bypass"].isBool())throw std::runtime_error("Invalid rack bypass");n->bypass=static_cast<bool>(value["bypass"]);
        n->keyLow=integer(value["keyLow"],0,127);n->keyHigh=integer(value["keyHigh"],n->keyLow,127);n->velocityLow=integer(value["velocityLow"],1,127);n->velocityHigh=integer(value["velocityHigh"],n->velocityLow,127);n->channel=integer(value["channel"],0,16);
        const auto kind=value["kind"].toString();n->kind=kind=="device"?0:kind=="serial"?1:kind=="parallel"?2:-1;if(n->kind<0)throw std::runtime_error("Invalid rack topology");
        n->audio.setSize(2,block);n->midi.ensureSize(131072);
        if(n->kind==0){if(++devices>maxDevices)throw std::runtime_error("Rack device limit");n->leaf=device(value["device"].toString());if(!value["controls"].isObject())throw std::runtime_error("Invalid device controls");
            for(const auto& key:value["controls"].getDynamicObject()->getProperties()){bool found=false;for(const auto& c:n->leaf.controls)if(c.id==key.name.toString()){c.value->store(scalar(key.value,c.low,c.high));found=true;break;}if(!found)throw std::runtime_error("Unknown rack control");}
            n->leaf.processor->setPlayHead(playhead);n->leaf.processor->setRateAndBufferSizeDetails(sampleRate,block);n->leaf.processor->prepareToPlay(sampleRate,block);n->latency=n->leaf.processor->getLatencySamples();instrument=instrument||n->leaf.instrument;tail=juce::jmax(tail,n->leaf.processor->getTailLengthSeconds());
        }else{const auto* children=value["children"].getArray();if(!children||children->size()>8)throw std::runtime_error("Rack branch limit");for(const auto& v:*children){auto child=build(v,depth+1,block,sampleRate,playhead);n->latency=n->kind==1?n->latency+child->latency:juce::jmax(n->latency,child->latency);n->children.push_back(std::move(child));}
            if(n->kind==2&&n->children.empty())throw std::runtime_error("Parallel containers need branches");
            if(n->kind==2)for(auto& child:n->children)child->align.prepare(n->latency-child->latency);
        }
        if(n->latency<0||n->latency>maxLatency)throw std::runtime_error("Rack latency limit");n->dry.prepare(n->latency);n->reset();return n;
    }
};
OpenStudioFXRack::OpenStudioFXRack(){for(size_t i=0;i<macros.size();++i){auto* p=new juce::AudioParameterFloat(juce::ParameterID("macro"+juce::String(static_cast<int>(i+1)),1),"Macro "+juce::String(static_cast<int>(i+1)),0.0f,1.0f,0.0f);addParameter(p);macros[i]=p;}publish(blank());}
OpenStudioFXRack::~OpenStudioFXRack()=default;
juce::AudioProcessorEditor* OpenStudioFXRack::createEditor(){return new juce::GenericAudioProcessorEditor(*this);}
bool OpenStudioFXRack::isBusesLayoutSupported(const BusesLayout& l)const{return l.getMainInputChannelSet()==juce::AudioChannelSet::stereo()&&l.getMainOutputChannelSet()==juce::AudioChannelSet::stereo();}
void OpenStudioFXRack::prepareToPlay(double sampleRate,int block){const std::lock_guard<std::mutex> config(configurationLock);juce::MemoryBlock state;getStateInformation(state);rate=sampleRate;capacity=juce::jlimit(1,maxBlock,block);publish(juce::JSON::parse(juce::String::fromUTF8(static_cast<const char*>(state.getData()),static_cast<int>(state.getSize()))));}
void OpenStudioFXRack::releaseResources(){reset();}
void OpenStudioFXRack::reset(){const juce::SpinLock::ScopedLockType guard(graphLock);if(graph)graph->root->reset();}
bool OpenStudioFXRack::publish(const juce::var& value){try{
    if(integer(value["version"],1,1)!=1)return false;text(value["name"],80);const auto* values=value["macros"].getArray();const auto* maps=value["mappings"].getArray();if(!values||values->size()!=8||!maps||maps->size()>64)return false;
    for(const auto& macro:*values){text(macro["name"],40);scalar(macro["value"],0,1);}
    auto next=std::make_unique<Graph>();next->panic.ensureSize(1024);next->root=next->build(value["root"],0,capacity,rate,getPlayHead());if(next->instrument&&!instrumentAllowed.load())return false;std::set<juce::String> targets;
    for(const auto& map:*maps){const auto id=map["nodeId"].toString(),control=map["control"].toString();const auto it=next->nodes.find(id);if(it==next->nodes.end()||!targets.insert(id+":"+control).second)return false;auto* n=it->second;std::atomic<float>* target=nullptr;float lo=0,hi=1;
        if(control=="gainDb"){target=&n->gain;lo=-60;hi=12;}else if(control=="pan"){target=&n->pan;lo=-1;hi=1;}else for(const auto& c:n->leaf.controls)if(c.id==control){target=c.value;lo=c.low;hi=c.high;break;}
        if(!target||control=="delayL"||control=="delayR")return false;next->mappings.push_back({target,integer(map["macro"],0,7),scalar(map["min"],lo,hi),scalar(map["max"],lo,hi),scalar(map["curve"],.25f,4)});
    }
    const auto copy=value.clone();std::unique_ptr<Graph> retired;{const juce::SpinLock::ScopedLockType guard(graphLock);retired=std::move(graph);graph=std::move(next);document=copy;instrument.store(graph->instrument);tail.store(graph->root->tailSeconds()+graph->root->latency/rate);for(int i=0;i<8;++i)static_cast<juce::AudioProcessorParameter*>(macros[static_cast<size_t>(i)])->setValue(static_cast<float>(static_cast<double>((*values)[i]["value"])));setLatencySamples(graph->root->latency);midiOverflows.store(0);}return true;
}catch(...){return false;}}
void OpenStudioFXRack::processBlock(juce::AudioBuffer<float>& buffer,juce::MidiBuffer& midi){const juce::SpinLock::ScopedTryLockType lease(graphLock);if(!lease.isLocked()||!graph)return;const int count=buffer.getNumSamples();if(count>capacity||buffer.getNumChannels()<2){buffer.clear();return;}
    bool overflow=false;int events=0;for(const auto metadata:midi)if(++events>maxEvents||metadata.numBytes>3){overflow=true;break;}
    graph->panic.clear();if(overflow){++midiOverflows;graph->root->reset();for(int ch=1;ch<=16;++ch)graph->panic.addEvent(juce::MidiMessage::allSoundOff(ch),0);}
    for(const auto& mapping:graph->mappings){const float normalized=macros[static_cast<size_t>(mapping.macro)]->get();mapping.target->store(mapping.low+(mapping.high-mapping.low)*std::pow(normalized,mapping.curve));}
    graph->root->process(buffer,overflow?graph->panic:midi,count);tail.store(graph->root->tailSeconds()+graph->root->latency/rate);for(int ch=0;ch<2;++ch)buffer.copyFrom(ch,0,graph->root->audio,ch,0,count);
    // Child MIDI is deliberately local. Parallel branches must not duplicate
    // notes/controllers on an external downstream MIDI output.
}
void OpenStudioFXRack::getStateInformation(juce::MemoryBlock& dest){juce::var value;{const juce::SpinLock::ScopedLockType guard(graphLock);value=document.clone();}for(int i=0;i<8;++i)value["macros"].getArray()->getReference(i).getDynamicObject()->setProperty("value",macros[static_cast<size_t>(i)]->get());const auto json=juce::JSON::toString(value,true);dest.replaceAll(json.toRawUTF8(),static_cast<size_t>(json.getNumBytesAsUTF8()));}
bool OpenStudioFXRack::restore(const void* data,int size){const std::lock_guard<std::mutex> config(configurationLock);if(!data||size<=0||size>1048576)return false;return publish(juce::JSON::parse(juce::String::fromUTF8(static_cast<const char*>(data),size)));}
void OpenStudioFXRack::setStateInformation(const void* data,int size){restore(data,size);}
juce::var OpenStudioFXRack::catalog(){juce::Array<juce::var> list;for(const auto* name:{"OpenStudio Gain Phase","OpenStudio Graphic EQ","OpenStudio Reverb","OpenStudio Saturator","OpenStudio Compressor","OpenStudio Delay","OpenStudio Chorus","OpenStudio Basic Synth","OpenStudio Piano","OpenStudio Drums"}){auto d=device(name);auto* entry=new juce::DynamicObject();entry->setProperty("name",name);entry->setProperty("instrument",d.instrument);juce::Array<juce::var> controls;for(const auto& c:d.controls){auto* v=new juce::DynamicObject();v->setProperty("id",c.id);v->setProperty("min",c.low);v->setProperty("max",c.high);v->setProperty("initial",c.value->load());controls.add(v);}entry->setProperty("controls",controls);list.add(entry);}return list;}
