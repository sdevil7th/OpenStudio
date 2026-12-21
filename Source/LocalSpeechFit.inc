// Private, offline publication path shared by timing fit and sentence replacement.
template<class Prepare, class Render>
juce::var publishDerivedSpeech(const juce::File& root, const juce::var& options,
                               const juce::var& source, const std::atomic<bool>& cancelled,
                               Prepare prepare, Render render)
{
    const auto folder=jobFolder(root,options),project=projectFolder(root,options);const auto requestId=identity(options["requestId"]);
    juce::InterProcessLock lock("OpenStudio-speech-"+requestId);if(!lock.enter(0))fail("This speech request is running.");const juce::ScopeGuard unlock{[&]{lock.exit();}};
    if(folder.exists())fail("This speech request already exists. Inspect its retained output.");
    juce::InterProcessLock admission("OpenStudio-speech-project-"+identity(options["projectId"]));
    if(!admission.enter(0))fail("Another app is preparing speech history. Retry after it finishes.");
    bool held=true;const juce::ScopeGuard release{[&]{if(held)admission.exit();}};
    int count=0;for(const auto& f:project.findChildFiles(juce::File::findDirectories,false))if(f.getChildFile("job.json").existsAsFile())++count;
    if(count>=maxSpeechRequests)fail("This project has 2048 speech requests. Forget a history entry first; audio is retained.");
    if(folder.createDirectory().failed())fail("Could not create the derived speech request folder.");
    auto job=source.clone();for(const auto* key:{"sha256","filePath","duration","channels","wordOnsets"})job.getDynamicObject()->removeProperty(key);
    put(job,"requestId",requestId);put(job,"state","running");put(job,"createdAt",juce::Time::currentTimeMillis());put(job,"error","");
    prepare(job);
    save(folder,job);admission.exit();held=false;
    try
    {
        if (cancelled.load()) fail("Speech edit cancelled.");
        juce::TemporaryFile staged(folder.getChildFile("audio.wav"));
        const auto expected = render(staged.getFile());
        probe(staged.getFile(), job);
        if (std::abs(static_cast<double>(job["duration"]) - expected) > 1e-9) fail("Speech edit length changed.");
        save(folder,job);
        if(cancelled.load())fail("Speech edit cancelled before publication.");
        if(!staged.overwriteTargetFileWithTemporary())fail("Speech edit publication failed.");
        put(job,"filePath",folder.getChildFile("audio.wav").getFullPathName());put(job,"state","done");save(folder,job);
        auto result=object();put(result,"success",true);put(result,"published",true);put(result,"job",job);return result;
    }
    catch(const std::exception& e){put(job,"state",cancelled.load()?"cancelled":"error");put(job,"error",juce::String::fromUTF8(e.what()));try{save(folder,job);}catch(...){}throw;}
}

// Included inside LocalSpeech's private namespace. Existing journal/recovery
// ownership applies equally to derived timing alternatives.
juce::var fitAt(const juce::File& root,const juce::var& options,const std::atomic<bool>& cancelled)
{
    auto sourceOptions=options.clone();put(sourceOptions,"requestId",identity(options["sourceRequestId"]));
    const auto sourceFolder=jobFolder(root,sourceOptions);
    auto source=reconcile(sourceFolder,read(sourceFolder,identity(options["projectId"])),true);
    if(source.hasProperty("fit"))fail("Fit the original speech result, not a previously fitted alternative.");
    if(!options["sourceSha256"].isString()||source["sha256"]!=options["sourceSha256"])fail("The original speech source changed. Inspect it again.");
    const auto cue=options["cue"];const double start=static_cast<double>(cue["start"]),end=static_cast<double>(cue["end"]);
    const auto numeric=[](const juce::var& n){return n.isInt()||n.isInt64()||n.isDouble();};
    if(!cue.isObject()||cue["id"]!=source["cue"]["id"]||cue["text"]!=source["cue"]["text"]||cue["kind"].toString()!="speech"
        ||!cue["voiceId"].isString()||cue["voiceId"].toString().length()>128||!numeric(cue["start"])||!numeric(cue["end"])
        ||!std::isfinite(start)||!std::isfinite(end)||start<0||end>86400||end<=start)
        fail("Fit the unchanged script to its current saved speech cue.");
    const auto assigned=cue["dialogue"]["language"].toString().toLowerCase();
    const auto provider=source["provider"].toString();
    const auto spoken=SpeechCloneProvider::isClone(provider)?VoiceCloning::languageTag(provider,source["language"].toString()):source["language"].toString().toLowerCase();
    if(assigned.isNotEmpty()&&assigned!="und"&&assigned.upToFirstOccurrenceOf("-",false,false)!=spoken.upToFirstOccurrenceOf("-",false,false))fail("The original speech does not match the saved cue language.");
    const double requested=end-start,sampleRate=static_cast<double>(source["sampleRate"]),duration=static_cast<double>(source["duration"]);
    if(!std::isfinite(requested)||requested<.5||requested>30||duration>30)fail(juce::String::fromUTF8("Timing fit supports 0.5–30 second phrases and cue windows."));
    const int targetSamples=static_cast<int>(std::floor(juce::jmin(86400.0,requested)*sampleRate+1e-7));
    const double target=targetSamples/sampleRate,ratio=target/duration;
    if(duration>30||requested<.5||requested>30||ratio<.8-1e-6||ratio>1.25+1e-6
        ||(source["provider"].toString()=="qwen3-local"&&target>=20))fail(juce::String::fromUTF8("Fit needs a 0.5–30 second cue within 80–125% of the original duration; cloned output must stay under 20 seconds. Rewrite, regenerate or extend the cue instead."));
    return publishDerivedSpeech(root, options, source, cancelled, [&](auto& job) {
        put(job,"cue",captureSpeechCue(cue));
    auto fit=object();put(fit,"version",1);put(fit,"algorithm","signalsmith-stretch-v1");put(fit,"sourceRequestId",source["requestId"]);put(fit,"sourceSha256",source["sha256"]);
    put(fit,"sourceDuration",duration);put(fit,"targetDuration",target);put(fit,"ratio",ratio);put(job,"fit",fit);
    }, [&](const juce::File& output) {
        if(cancelled.load())fail("Speech timing fit cancelled before rendering.");
        const juce::File original(source["filePath"].toString());juce::WavAudioFormat wav;
        auto inputStream=original.createInputStream();if(!inputStream)fail("The original speech file is unavailable.");
        std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(inputStream.release(),true));
        if(!reader||reader->lengthInSamples>reader->sampleRate*30||reader->sampleRate!=sampleRate||reader->numChannels<1||reader->numChannels>2)fail("The original speech file changed.");
        juce::AudioBuffer<float> input(static_cast<int>(reader->numChannels),static_cast<int>(reader->lengthInSamples));
        if(!reader->read(&input,0,input.getNumSamples(),0,true,true))fail("The original speech could not be read.");reader.reset();
        if(juce::SHA256(original).toHexString()!=source["sha256"].toString())fail("The original speech changed while reading.");
        auto audio=fitSpeechTiming(input,sampleRate,targetSamples,cancelled);
        auto stream=output.createOutputStream();if(!stream)fail("Timing-fit output could not be opened.");
        auto* raw=stream.get();std::unique_ptr<juce::OutputStream> writerStream=std::move(stream);
        auto writer=wav.createWriterFor(writerStream,juce::AudioFormatWriterOptions().withSampleRate(sampleRate).withNumChannels(audio.getNumChannels()).withBitsPerSample(32));
        if(!writer)fail("Timing-fit WAV writer is unavailable.");
        if(!writer->writeFromAudioSampleBuffer(audio,0,audio.getNumSamples())||!writer->flush()||raw->getStatus().failed())fail("Timing-fit audio could not be written completely.");writer.reset();
        return target;
    });
}
