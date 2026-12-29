#pragma once

// Opt-in evidence only: compare a vendor's direct SDK processing in realtime
// and offline modes, without the application's track graph or export mixer.
inline juce::var checkVendorRenderDiagnostic()
{
    const auto fixturePath=juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_VENDOR_RENDER_PROJECT",{});
    const auto pluginPath=juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_FX_REGRESSION_PLUGIN",{});
    const auto outputPath=juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_VENDOR_RENDER_OUTPUT",{});
    auto* result=new juce::DynamicObject();
    result->setProperty("name","Direct vendor cold/reset rendering");
    result->setProperty("audioQuality","not_asserted");
    result->setProperty("repeatParity","diagnostic_only");
    const auto preparationMs = juce::jlimit(0, 5000, juce::SystemStats::getEnvironmentVariable(
        "OPENSTUDIO_VENDOR_DIAGNOSTIC_SETTLE_MS", "0").getIntValue());
    result->setProperty("preparationMs", preparationMs);
    const int primeBlocks=juce::jlimit(0,128,juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_VENDOR_DIAGNOSTIC_PRIME_BLOCKS","0").getIntValue());
    result->setProperty("primeBlocks",primeBlocks);
    result->setProperty("pass",false);
    if(fixturePath.isEmpty() || pluginPath.isEmpty() || outputPath.isEmpty())return juce::var(result);
    const auto project=juce::JSON::parse(juce::File(fixturePath).loadFileAsString());
    const auto* tracks=project["tracks"].getArray();
    if(tracks == nullptr || tracks->isEmpty())return juce::var(result);
    PluginManager manager;
    std::optional<juce::PluginDescription> selected;
    for(const auto& candidate:manager.getAvailablePlugins())
    {
        const bool samePath=juce::File::isAbsolutePath(pluginPath)&&juce::File::isAbsolutePath(candidate.fileOrIdentifier)
            &&juce::File(pluginPath)==juce::File(candidate.fileOrIdentifier);
        if(candidate.createIdentifierString()!=pluginPath&&!samePath)continue;
        if(selected){result->setProperty("error","Multiple classes match that module. Choose the saved catalog identifier.");return juce::var(result);}
        selected=candidate;
    }
    if(!selected||manager.usesIsolatedHosting(*selected))
    {result->setProperty("error","Direct SDK diagnostics require one catalogued in-process plugin.");return juce::var(result);}
    int trackIndex=-1,slotIndex=-1;
    const auto identifier=selected->createIdentifierString();
    for(int t=0;t<tracks->size();++t)
    {
        const auto paths=tracks->getReference(t)["trackFXPaths"];
        for(int slot=0;slot<paths.size();++slot)
        {
            const auto saved=paths[slot].toString();
            if(saved!=identifier&&saved!=selected->fileOrIdentifier)continue;
            if(slotIndex>=0){result->setProperty("error","Ambiguous saved plugin slot. Choose a fixture with one matching track insert.");return juce::var(result);}
            trackIndex=t;slotIndex=slot;
        }
    }
    if(slotIndex<0){result->setProperty("error","The selected plugin has no matching saved track insert.");return juce::var(result);}
    const auto& track=tracks->getReference(trackIndex);
    const auto* clips=track["clips"].getArray();
    const auto* states=track["trackFXStates"].getArray();
    if(clips == nullptr || clips->isEmpty() || states == nullptr || slotIndex>=states->size())return juce::var(result);
    const auto& clip=clips->getReference(0);
    juce::AudioFormatManager formats;formats.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(juce::File(clip["filePath"].toString())));
    juce::MemoryBlock state;
    if(!reader || !state.fromBase64Encoding(states->getReference(slotIndex).toString())||state.getSize()==0)return juce::var(result);
    result->setProperty("savedTrackIndex",trackIndex);result->setProperty("savedSlotIndex",slotIndex);
    result->setProperty("pluginIdentifier",identifier);
    result->setProperty("savedStateSha256",juce::SHA256(state).toHexString());
    const double rate=reader->sampleRate;
    constexpr int blockSize=2048;
    const int samples=juce::roundToInt(8.0*rate);
    juce::AudioBuffer<float> source(2,samples);
    const auto fileStart=static_cast<juce::int64>(std::llround((5.0-static_cast<double>(clip["startTime"])+static_cast<double>(clip["offset"]))*rate));
    if(!reader->read(&source,0,samples,fileStart,true,true))return juce::var(result);
    if(reader->numChannels == 1)source.copyFrom(1,0,source,0,0,samples);
    struct Clock final : juce::AudioPlayHead {
        double rate=44100.0;juce::int64 sample=0;
        juce::Optional<PositionInfo> getPosition() const override {
            PositionInfo info;info.setTimeInSamples(sample);info.setTimeInSeconds(static_cast<double>(sample)/rate);
            info.setBpm(120);info.setPpqPosition(static_cast<double>(sample)/rate*2);info.setIsPlaying(true);return info;
        }
    };
    const auto parameterDigest=[](const juce::AudioProcessor& processor){
        juce::MemoryOutputStream bytes;
        for(const auto* parameter:processor.getParameters())bytes.writeFloat(parameter->getValue());
        return juce::SHA256(bytes.getData(),bytes.getDataSize()).toHexString();
    };
    juce::Array<juce::var> runs;bool passed=true;
    for(const int style : {0,1,2})for(const bool offline : {true,false}) {
        const bool reapply=style>0;
        const bool componentOnly=style==2;
        const auto withoutOverlay=[](juce::MemoryBlock& blob) {
            if(auto xml=juce::AudioProcessor::getXmlFromBinary(blob.getData(),static_cast<int>(blob.getSize()))) {
                if(auto* overlay=xml->getChildByName("OpenStudioHostParameters"))xml->removeChildElement(overlay,true);
                juce::AudioProcessor::copyXmlToBinary(*xml,blob);
            }
        };
        auto plugin=manager.loadPlugin(*selected,rate,blockSize);
        const auto* instance=dynamic_cast<const juce::AudioPluginInstance*>(plugin.get());
        if(!instance||manager.getPluginIdentifier(instance->getPluginDescription())!=identifier) {passed=false;continue;}
        juce::MemoryBlock initial(state);if(componentOnly)withoutOverlay(initial);
        plugin->setStateInformation(initial.getData(),static_cast<int>(initial.getSize()));
        juce::MemoryBlock original;plugin->getStateInformation(original);
        if(componentOnly)withoutOverlay(original);
        juce::AudioBuffer<float> first;
        for(int pass=0;pass<2;++pass) {
            plugin->setNonRealtime(offline);plugin->prepareToPlay(rate,blockSize);plugin->reset();
            if(pass || reapply)plugin->setStateInformation(original.getData(),static_cast<int>(original.getSize()));
            Clock clock;clock.rate=rate;clock.sample=static_cast<juce::int64>(std::llround(5.0*rate));plugin->setPlayHead(&clock);
            const int channels=juce::jmax(2,plugin->getTotalNumInputChannels(),plugin->getTotalNumOutputChannels());
            if(channels>32) {plugin->setPlayHead(nullptr);passed=false;break;}
            juce::AudioBuffer<float> output(2,samples),block(channels,blockSize);
            std::exception_ptr error;
            if (primeBlocks>0) {
                std::thread firstProcess([&]{
                    try {
                        juce::MidiBuffer empty;
                        for(int n=0;n<primeBlocks;++n) {
                            block.setNotClear(); block.clear(); empty.clear(); plugin->processBlock(block,empty);
                        }
                    } catch (...) { error=std::current_exception(); }
                });
                firstProcess.join();
                if (error) {plugin->setPlayHead(nullptr);passed=false;break;}
            }
            if (preparationMs > 0)
                juce::MessageManager::getInstance()->runDispatchLoopUntil(preparationMs);
            if (primeBlocks>0) plugin->reset();
            const auto beforeParameters=parameterDigest(*plugin);
            std::thread worker([&] {
                try {
                    juce::MidiBuffer midi;
                    for(int offset=0;offset<samples;offset+=blockSize) {
                        const int count=juce::jmin(blockSize,samples-offset);block.setSize(channels,count,false,false,true);block.clear();
                        for(int channel=0;channel<juce::jmin(channels,2);++channel)block.copyFrom(channel,0,source,channel,offset,count);
                        plugin->processBlock(block,midi);
                        for(int channel=0;channel<2;++channel)output.copyFrom(channel,offset,block,channel,0,count);
                        clock.sample+=count;midi.clear();
                    }
                }catch(...) {error=std::current_exception();}
            });worker.join();plugin->setPlayHead(nullptr);
            const auto name=juce::String(offline ? "offline" : "realtime")+(componentOnly ? "-component-state" : reapply ? "-restored" : "")+(pass ? "-repeat" : "-cold");
            const auto file=juce::File(outputPath).getChildFile(name+".wav");
            bool finite=!error;
            for(int channel=0;channel<2;++channel)for(int sample=0;sample<samples;++sample)finite=finite && std::isfinite(output.getSample(channel,sample));
            const bool written=finite && writeProbeWave(file,output,rate);passed=passed && written;
            auto* run=new juce::DynamicObject();run->setProperty("name",name);run->setProperty("file",file.getFullPathName());run->setProperty("pass",written);
            run->setProperty("recapturedStateSha256",juce::SHA256(original).toHexString());
            run->setProperty("beforeParametersSha256",beforeParameters);run->setProperty("afterParametersSha256",parameterDigest(*plugin));
            run->setProperty("parameterCount",plugin->getParameters().size());
            run->setProperty("sampleRate",rate);run->setProperty("sdkMode",juce::openStudioVST3PreparedProcessMode(*plugin));
            if(!pass)first.makeCopyOf(output);
            else {
                juce::Array<juce::var> windows;
                for(const auto& bounds : {std::pair<double,double>{.5,1.5},{3.,4.},{6.,7.5}}) {
                    double before=0,after=0,maxError=0;
                    for(int channel=0;channel<2;++channel)for(int sample=juce::roundToInt(bounds.first*rate);sample<juce::roundToInt(bounds.second*rate);++sample) {
                        const double a=first.getSample(channel,sample),b=output.getSample(channel,sample);before+=a*a;after+=b*b;maxError=juce::jmax(maxError,std::abs(a-b));
                    }
                    auto* window=new juce::DynamicObject();window->setProperty("start",5+bounds.first);window->setProperty("end",5+bounds.second);
                    window->setProperty("repeatMinusColdDB",10*std::log10(juce::jmax(1e-30,after)/juce::jmax(1e-30,before)));
                    window->setProperty("maxAbsoluteError",maxError);windows.add(juce::var(window));
                }
                run->setProperty("windows",windows);
            }
            runs.add(juce::var(run));
        }
        plugin->releaseResources();
    }
    result->setProperty("pass",passed && runs.size()==12);result->setProperty("runs",runs);return juce::var(result);
}
