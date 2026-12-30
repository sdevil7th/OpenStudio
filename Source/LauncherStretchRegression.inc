#include "LauncherStretch.h"
#if JUCE_WINDOWS && JUCE_DEBUG
#include <crtdbg.h>
namespace LauncherStretchHeap {
inline thread_local bool active=false;inline thread_local int allocations=0,frees=0;inline _CRT_ALLOC_HOOK previous=nullptr;
inline int hook(int kind,void* data,size_t size,int type,long request,const unsigned char* file,int line){
    if(active){if(kind==_HOOK_ALLOC||kind==_HOOK_REALLOC)++allocations;if(kind==_HOOK_FREE)++frees;}
    return previous?previous(kind,data,size,type,request,file,line):1;
}
}
#endif
juce::var TriggerEngine::runStretchRegression(const juce::File& outputDirectory){
    outputDirectory.createDirectory();auto* report=new juce::DynamicObject();juce::Array<juce::var> checks,artifacts;bool passed=true;
    const auto check=[&](const juce::String& name,bool ok){auto* value=new juce::DynamicObject();value->setProperty("name",name);value->setProperty("pass",ok);checks.add(value);passed=passed&&ok;};
    const juce::String trackId("stretch");const std::atomic<bool> cancelled{false};
    const auto write=[&](const juce::File& file,const juce::AudioBuffer<float>& pcm,double rate){std::unique_ptr<juce::OutputStream> stream=file.createOutputStream();juce::WavAudioFormat wav;auto writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(rate).withNumChannels(2).withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));return writer&&writer->writeFromAudioSampleBuffer(pcm,0,pcm.getNumSamples());};
    const auto document=[&](const juce::File& file){
        auto* clip=new juce::DynamicObject();clip->setProperty("id","source");clip->setProperty("filePath",file.getFullPathName());clip->setProperty("name","Stretch fixture");clip->setProperty("color","#38bdf8");clip->setProperty("duration",1.005);clip->setProperty("offset",.1);clip->setProperty("startTime",0);clip->setProperty("volumeDB",-3);clip->setProperty("fadeIn",0);clip->setProperty("fadeOut",0);clip->setProperty("sampleRate",44100);
        auto* stretch=new juce::DynamicObject();stretch->setProperty("mode","tempo");stretch->setProperty("beats",2);stretch->setProperty("downbeatSeconds",0);
        auto* slot=new juce::DynamicObject();slot->setProperty("id","stretch-slot");slot->setProperty("clip",juce::var(clip));slot->setProperty("mode","loop");slot->setProperty("follow","none");slot->setProperty("followBeats",4);slot->setProperty("stretch",juce::var(stretch));
        auto* data=new juce::DynamicObject();data->setProperty("numTracks",1);data->setProperty("numSlots",2);data->setProperty("trackIds",juce::Array<juce::var>{trackId});data->setProperty("slots",juce::Array<juce::var>{juce::var(juce::Array<juce::var>{juce::var(slot),juce::var()})});return juce::var(data);
    };
    std::array<juce::File,3> files;juce::AudioBuffer<float> source(2,53141);
    for(int kind=0;kind<3;++kind){
        for(int i=0;i<source.getNumSamples();++i){const double time=static_cast<double>(i)/44100-.1;float sample=0;
            if(time<0||time>=1.005)sample=.9f;
            else if(kind==0){const double phase=std::fmod(time,.25);sample=static_cast<float>(.16*std::exp(-phase*42)*std::sin(2*juce::MathConstants<double>::pi*75*phase)+.025*std::exp(-phase*700));}
            else if(kind==1){for(int h=1;h<=12;++h)sample+=static_cast<float>(.025/h*std::sin(2*juce::MathConstants<double>::pi*140*h*time));}
            else sample=static_cast<float>(.15*std::sin(2*juce::MathConstants<double>::pi*440*time));
            source.setSample(0,i,sample);source.setSample(1,i,sample*.8f);
        }
        files[static_cast<size_t>(kind)]=outputDirectory.getChildFile(juce::String(kind==0?"transient-source":kind==1?"vowel-like-source":"sustained-source")+".wav");check("stretch_source_fixture_"+juce::String(kind),write(files[static_cast<size_t>(kind)],source,44100));
    }
    {
        PlaybackEngine player;player.setOfflineSourceReads(true);player.addClip(files[2],0,1.005,trackId,.1,-3);
        const auto key=PlaybackEngine::prepareTrackContinuityKey(trackId);juce::String error;
        auto prepared=LauncherStretchSource::prepare(player,trackId,key,1.005,2,0,cancelled,error);
        juce::AudioBuffer<float> decoded(2,48240);decoded.clear();player.fillTrackBuffer(trackId,decoded,0,48240,48000,false,key);
        bool joins=prepared&&prepared->pcm.getNumSamples()==48000;float endpointError=0;
        if(joins)for(int c=0;c<2;++c)for(const auto& pair:std::array<std::array<int,2>,4>{{{0,48000},{239,239},{240,240},{47999,47999}}})
            endpointError=juce::jmax(endpointError,std::abs(prepared->pcm.getSample(c,pair[0])-decoded.getSample(c,pair[1])));
        // Independent decoder block partitions may differ at float precision.
        joins=joins&&endpointError<1e-6f;report->setProperty("loopSeamEndpointError",endpointError);
        check("stretch_loop_blends_tail_into_head_at_seam",joins);
    }
    int allocations=0,frees=0;bool heapMeasured=false;double maxMs=0,totalMs=0;int blocks=0;
    const auto run=[&](TriggerEngine& engine,int frames,int blockSize,juce::AudioBuffer<float>* retained,double startTime=0.0){
        juce::AudioBuffer<float> block(2,juce::jmax(blockSize,1024));
        for(int first=0;first<frames;first+=blockSize){const int n=juce::jmin(blockSize,frames-first);block.clear();
#if JUCE_WINDOWS && JUCE_DEBUG
            LauncherStretchHeap::allocations=LauncherStretchHeap::frees=0;LauncherStretchHeap::previous=_CrtSetAllocHook(LauncherStretchHeap::hook);LauncherStretchHeap::active=true;
#endif
            const auto start=juce::Time::getHighResolutionTicks();
            {Block lease(engine,startTime+static_cast<double>(first)/48000,n,48000,true);lease.replaceAudio(trackId,block);}
            const auto elapsed=juce::Time::highResolutionTicksToSeconds(juce::Time::getHighResolutionTicks()-start)*1000;
#if JUCE_WINDOWS && JUCE_DEBUG
            LauncherStretchHeap::active=false;_CrtSetAllocHook(LauncherStretchHeap::previous);allocations+=LauncherStretchHeap::allocations;frees+=LauncherStretchHeap::frees;heapMeasured=true;
#endif
            maxMs=juce::jmax(maxMs,elapsed);totalMs+=elapsed;++blocks;
            if(retained)for(int ch=0;ch<2;++ch)retained->copyFrom(ch,first,block,ch,0,n);
        }
    };
    juce::AudioBuffer<float> reference(2,144000);
    for(int kind=0;kind<3;++kind)for(double bpm:{60.0,120.0,240.0}){
        juce::String error;auto grid=prepare(document(files[static_cast<size_t>(kind)]),cancelled,error);TriggerEngine engine;engine.publish(grid,"stretch");engine.setBaseTempo(bpm);engine.setQuantize(TriggerQuantizeMode::None);
        const bool primed=engine.prepareStretchLaunch(0,0,false,0,"stretch",[]{return true;});juce::AudioBuffer<float> pcm(2,144000);pcm.clear();
        if(primed)run(engine,144000,127,&pcm);
        bool finite=true;for(int ch=0;ch<2;++ch)for(int i=0;i<pcm.getNumSamples();++i)finite=finite&&std::isfinite(pcm.getSample(ch,i));
        check("stretch_fixed_ratio_"+juce::String(kind)+"_"+juce::String(bpm),grid&&primed&&finite&&pcm.getMagnitude(0,12000)==0&&pcm.getMagnitude(12000,132000)>.001f&&pcm.getMagnitude(0,144000)<.5f);
        const auto file=outputDirectory.getChildFile("kind-"+juce::String(kind)+"-bpm-"+juce::String(bpm)+".wav");check("stretch_write_fixture_"+juce::String(kind)+"_"+juce::String(bpm),write(file,pcm,48000));
        auto* artifact=new juce::DynamicObject();artifact->setProperty("kind",kind);artifact->setProperty("tempo",bpm);artifact->setProperty("path",file.getFullPathName());artifact->setProperty("diagnostic_only",true);artifacts.add(juce::var(artifact));
        if(kind==2&&bpm==120)reference.makeCopyOf(pcm);
        engine.stopAll();
    }
    for(int size:{64,1024}){
        juce::String error;auto grid=prepare(document(files[2]),cancelled,error);TriggerEngine engine;engine.publish(grid,"stretch");engine.setQuantize(TriggerQuantizeMode::None);engine.prepareStretchLaunch(0,0,false,0,"stretch",[]{return true;});juce::AudioBuffer<float> pcm(2,144000);pcm.clear();run(engine,144000,size,&pcm);
        float difference=0;for(int ch=0;ch<2;++ch)for(int i=0;i<144000;++i)difference=juce::jmax(difference,std::abs(reference.getSample(ch,i)-pcm.getSample(ch,i)));
        check("stretch_host_block_independence_"+juce::String(size),difference<1e-6f);
    }
    {
        juce::String error;auto grid=prepare(document(files[2]),cancelled,error);TriggerEngine engine;engine.publish(grid,"stretch");engine.setQuantize(TriggerQuantizeMode::None);engine.setTempoMarkers(R"([{"time":1,"tempo":60},{"time":2,"tempo":240}])");
        check("stretch_marker_prime",engine.prepareStretchLaunch(0,0,false,0,"stretch",[]{return true;}));engine.startCapture("print");juce::AudioBuffer<float> pcm(2,144000);pcm.clear();run(engine,144000,127,&pcm);check("stretch_tempo_map_clock",std::abs(static_cast<double>(engine.getGridState()["slots"][0]["position"])-.25125)<1e-5);engine.finishCapture();
        const auto capture=engine.getCapture();const auto* rows=capture["rows"].getArray();const bool hasRow=rows&&rows->size()==1;
        bool exact=hasRow&&capture["error"].toString().isEmpty();juce::File print;
        if(hasRow){print=juce::File((*rows)[0]["clip"]["filePath"].toString());juce::AudioFormatManager fm;fm.registerBasicFormats();std::unique_ptr<juce::AudioFormatReader> reader(fm.createReaderFor(print));exact=exact&&reader&&reader->lengthInSamples==132000;juce::AudioBuffer<float> decoded(2,132000);decoded.clear();if(reader)reader->read(&decoded,0,132000,0,true,true);for(int ch=0;ch<2;++ch)for(int i=0;i<132000;++i)exact=exact&&decoded.getSample(ch,i)==pcm.getSample(ch,i+12000);
            check("stretch_capture_source_provenance",(*rows)[0]["clip"]["launcherStretch"]["source"]["filePath"].toString()==files[2].getFullPathName()&&static_cast<int>((*rows)[0]["clip"]["sampleRate"])==48000);
            print.copyFileTo(outputDirectory.getChildFile("captured-tempo-map.wav"));}
        check("stretch_capture_exact_pre_fx_pcm",exact);engine.discardCapture("print");check("stretch_discard_removes_uninserted_print",print!=juce::File()&&!print.exists());
        check("stretch_can_reprime_after_stop",engine.prepareStretchLaunch(0,0,false,3,"stretch",[]{return true;}));engine.stopSlot(0,0);juce::AudioBuffer<float> block(2,1024);block.clear();{Block lease(engine,3,1024,48000,true);lease.replaceAudio(trackId,block);}check("stretch_queued_launch_cancelled",block.getMagnitude(0,1024)==0);
        engine.setTempoMarkers("[]");engine.setBaseTempo(300);check("stretch_out_of_range_rejected",!engine.prepareStretchLaunch(0,0,false,3.1,"stretch",[]{return true;}));
    }
    {
        juce::String error;auto grid=prepare(document(files[0]),cancelled,error);TriggerEngine engine;engine.publish(grid,"stretch");engine.setQuantize(TriggerQuantizeMode::None);engine.prepareStretchLaunch(0,0,false,0,"stretch",[]{return true;});run(engine,48000,1024,nullptr);engine.startCapture("edited");engine.setBaseTempo(130);juce::AudioBuffer<float> block(2,64);block.clear();{Block lease(engine,1,64,48000,true);lease.replaceAudio(trackId,block);}
        check("stretch_live_tempo_edit_stops_and_invalidates_capture",engine.getGridState()["slots"][0]["error"].toString().contains("tempo")&&engine.getCapture()["error"].toString().isNotEmpty());engine.discardCapture("edited");
        engine.stopAll();engine.prepareStretchLaunch(0,0,false,1.1,"stretch",[]{return true;});{Block lease(engine,1.1,64,96000,true);lease.replaceAudio(trackId,block);}check("stretch_unsupported_device_rate_explained",engine.getGridState()["slots"][0]["error"].toString().contains("48 kHz"));
    }
    {
        juce::String error;auto grid=prepare(document(files[0]),cancelled,error);TriggerEngine engine;engine.publish(grid,"stretch");engine.setQuantize(TriggerQuantizeMode::None);
        int calls=0;const bool accepted=engine.prepareStretchLaunch(0,0,false,0,"stretch",[&]{if(++calls==2)engine.reset();return true;});check("stretch_retired_preparation_not_published",!accepted&&engine.getGridState()["slots"].size()==0);
        auto oversized=document(files[0]);oversized["slots"].getArray()->getReference(0).getArray()->set(1,oversized["slots"][0][0].clone());oversized["slots"][0][1].getDynamicObject()->setProperty("id","other");check("stretch_multiple_slots_rejected",!prepare(oversized,cancelled,error));
    }
    {
        juce::String error;auto grid=prepare(document(files[2]),cancelled,error);TriggerEngine engine;engine.publish(grid,"quantized");engine.setQuantize(TriggerQuantizeMode::Bar);
        check("stretch_quantized_prepare",engine.prepareStretchLaunch(0,0,false,0,"quantized",[]{return true;}));juce::AudioBuffer<float> pcm(2,100800);pcm.clear();run(engine,100800,127,&pcm);
        check("stretch_bar_launch_alignment",pcm.getMagnitude(0,96000)==0&&pcm.getMagnitude(96000,4800)>.001f);
        engine.stopSlot(0,0);bool stopped=true;juce::AudioBuffer<float> block(2,64);float last=0;
        for(int first=100800;first<192256;first+=64){block.clear();{Block lease(engine,static_cast<double>(first)/48000,64,48000,true);lease.replaceAudio(trackId,block);}for(int j=0;j<64;++j){if(first+j==191999)last=std::abs(block.getSample(0,j));if(first+j>=192000)stopped=stopped&&block.getSample(0,j)==0;}}
        check("stretch_quantized_stop_has_bounded_fade",stopped&&last<.001f);
    }
    {
        juce::String error;auto grid=prepare(document(files[2]),cancelled,error);TriggerEngine engine;engine.publish(grid,"repeat-capture");engine.setQuantize(TriggerQuantizeMode::None);
        engine.startCapture("first");engine.prepareStretchLaunch(0,0,false,0,"repeat-capture",[]{return true;});run(engine,48000,127,nullptr);engine.finishCapture();
        const auto first=engine.getCapture(true);juce::File retained(first["rows"][0]["clip"]["filePath"].toString());engine.discardCapture("first",true);
        check("stretch_capture_retains_accepted_print",retained.existsAsFile());
        engine.startCapture("second");engine.prepareStretchLaunch(0,0,false,1,"repeat-capture",[]{return true;});run(engine,72000,127,nullptr,1);engine.finishCapture();
        const auto second=engine.getCapture();juce::File next(second["rows"][0]["clip"]["filePath"].toString());juce::AudioFormatManager formats;formats.registerBasicFormats();
        std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(next));
        check("stretch_next_capture_has_fresh_file_and_frames",next!=retained&&next.existsAsFile()&&reader&&reader->lengthInSamples==60000);reader.reset();
        engine.discardCapture("second");engine.reset();check("stretch_retained_print_survives_project_retirement",retained.existsAsFile()&&!next.existsAsFile());retained.deleteFile();
    }
    {
        auto shifted=document(files[2]);shifted["slots"][0][0]["stretch"].getDynamicObject()->setProperty("downbeatSeconds",.123);
        juce::String error;auto grid=prepare(shifted,cancelled,error);TriggerEngine engine;engine.publish(grid,"downbeat");engine.setQuantize(TriggerQuantizeMode::None);engine.prepareStretchLaunch(0,0,false,0,"downbeat",[]{return true;});juce::AudioBuffer<float> pcm(2,144000);pcm.clear();run(engine,144000,127,&pcm);float difference=0;for(int i=24000;i<48000;++i)difference=juce::jmax(difference,std::abs(pcm.getSample(0,i)-reference.getSample(0,i)));
        check("stretch_downbeat_changes_source_rotation",difference>.001f);
    }
    {
        juce::String error;auto grid=prepare(document(files[2]),cancelled,error);TriggerEngine engine;engine.publish(grid,"capacity");engine.setQuantize(TriggerQuantizeMode::None);engine.startCapture("limit");engine.prepareStretchLaunch(0,0,false,0,"capacity",[]{return true;});run(engine,1459200,1024,nullptr);
        check("stretch_capture_capacity_is_explicit",static_cast<bool>(engine.getGridState()["captureReady"])&&engine.getCapture()["error"].toString().isNotEmpty());engine.discardCapture("limit");
    }
    check("stretch_callback_heap",!heapMeasured||(allocations==0&&frees==0));report->setProperty("audioThreadHeapMeasured",heapMeasured);report->setProperty("audioThreadAllocations",allocations);report->setProperty("audioThreadFrees",frees);
    report->setProperty("callbackMaxMs_diagnostic_only",maxMs);report->setProperty("callbackMeanMs_diagnostic_only",totalMs/juce::jmax(1,blocks));report->setProperty("diagnosticBlocks",blocks);
    report->setProperty("artifacts",artifacts);report->setProperty("checks",checks);report->setProperty("overallPass",passed);report->setProperty("subjectiveAudioQuality","not_asserted");report->setProperty("deadlineQualification","pending");return juce::var(report);
}
