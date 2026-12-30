// Included by VoiceCloning: optional original-voice samples, not human references.
juce::File designRoot(){const auto root=runtime().getChildFile("voice-design");plain(root);return root;}
bool designReady()
{
    if(!cloneSupported||!ready()||retirementFault.load())return false;
    const auto file=designRoot().getChildFile("ready.json");plain(file);if(!file.existsAsFile()||file.getSize()>4096)return false;
    const auto marker=juce::JSON::parse(file);const auto manifestFile=assets().getChildFile("voice-design-model.json");
    if(marker["id"].toString()!=designModelId||marker["manifestSha256"].toString()!=juce::SHA256(manifestFile).toHexString())return false;
    const auto manifest=juce::JSON::parse(manifestFile);if(!manifest["files"].isArray()||manifest["files"].size()!=11||!marker["files"].isArray()||marker["files"].size()!=11)return false;
    for(int i=0;i<manifest["files"].size();++i)
    {
        const auto item=manifest["files"][i],saved=marker["files"][i];
        const auto weight=designRoot().getChildFile("model").getChildFile(item["path"].toString());plain(weight);
        if(!weight.existsAsFile()||weight.getSize()!=static_cast<juce::int64>(item["size"])||saved["path"]!=item["path"]||weight.getLastModificationTime().toMilliseconds()!=static_cast<juce::int64>(saved["mtimeMs"]))return false;
    }
    return true;
}
juce::File designSampleFolder(const juce::var& id){const auto folder=base().getChildFile("design-samples").getChildFile(identity(id));plain(folder);return folder;}
void saveDesignRecord(const juce::File& file,const juce::var& value)
{
    const auto json=juce::JSON::toString(value);juce::MemoryBlock decoded(json.toRawUTF8(),static_cast<size_t>(json.getNumBytesAsUTF8()));const juce::ScopeGuard clear{[&]{decoded.fillWith(0);}};
    const auto encrypted=crypt(decoded,true);juce::TemporaryFile staged(file);
    if(!staged.getFile().replaceWithData(encrypted.getData(),encrypted.getSize())||!staged.overwriteTargetFileWithTemporary())fail("Voice design metadata could not be protected.");
}
juce::var readDesignRecord(const juce::var& id)
{
    const auto folder=designSampleFolder(id),file=folder.getChildFile("sample.design");plain(file);juce::MemoryBlock encrypted;
    if(!file.existsAsFile()||file.getSize()>16384||!file.loadFileAsData(encrypted))fail("The saved design sample is missing or invalid.");
    auto clear=crypt(encrypted,false);const juce::ScopeGuard erase{[&]{clear.fillWith(0);}};
    auto record=juce::JSON::parse(juce::String::fromUTF8(static_cast<const char*>(clear.getData()),static_cast<int>(clear.getSize())));
    if(!record.isObject()||static_cast<int>(record["version"])!=1||record["id"].toString()!=identity(id)||record["modelRevision"].toString()!=designRevision||record["policy"].toString()!=designPolicy||!static_cast<bool>(record["endOfSpeech"])||static_cast<int>(record["seed"])!=42)fail("Invalid original voice design identity.");
    if(transcriptHash(text(record["description"],600))!=record["descriptionHash"].toString())fail("The protected voice design description changed.");
    // All pre-language-selection records were generated with the fixed English worker.
    if (!record.hasProperty("language")) put(record, "language", "English");
    if (VoiceCloning::languageTag(record["language"].toString()).isEmpty()) fail("Unsupported original voice sample language.");
    const auto scriptHash = transcriptHash(text(record["text"], 160));
    if (record.hasProperty("scriptHash") && record["scriptHash"].toString() != scriptHash) fail("The protected design script changed.");
    put(record, "scriptHash", scriptHash);
    const auto audio=folder.getChildFile("audio.wav");plain(audio);if(!audio.existsAsFile()||audio.getSize()>2*1024*1024||juce::SHA256(audio).toHexString()!=record["sha256"].toString())fail("The saved design audio changed.");
    return record;
}
juce::var publicDesign(const juce::var& record)
{
    auto result=object();for(const auto* key:{"version","id","label","descriptionHash","sha256","duration","sampleRate","createdAt","modelRevision","policy","seed","endOfSpeech"})put(result,key,record[key]);
    put(result,"language",VoiceCloning::languageTag(record["language"].toString()));put(result,"scriptHash",record["scriptHash"]);
    put(result,"filePath",designSampleFolder(record["id"]).getChildFile("audio.wav").getFullPathName());return result;
}
juce::var designLibrary(const juce::File& references,const juce::String& action,const juce::var& options)
{
    auto result=object();put(result,"success",true);
    if(action=="speechDesignStatus")
    {
        juce::int64 present=0;const auto manifest=juce::JSON::parse(assets().getChildFile("voice-design-model.json"));
        if(manifest["files"].isArray())for(const auto& item:*manifest["files"].getArray()){const auto target=designRoot().getChildFile("model").getChildFile(item["path"].toString()),stage=target.getSiblingFile(target.getFileName()+".download");plain(target);plain(stage);present+=juce::jlimit<juce::int64>(0,static_cast<juce::int64>(item["size"]),stage.existsAsFile()?stage.getSize():target.getSize());}
        put(result,"available",cloneSupported);put(result,"runtimeReady",cloneSupported&&ready());put(result,"ready",designReady());put(result,"downloadBytes",juce::int64(4520159099LL));put(result,"presentBytes",present);return result;
    }
    if(action=="speechDesignList")
    {
        const auto root=base().getChildFile("design-samples");plain(root);const auto folders=root.findChildFiles(juce::File::findDirectories,false);if(folders.size()>16)fail("Voice design storage exceeds 16 samples.");juce::Array<juce::var> samples,issues;
        for(const auto& folder:folders)
        {
            const auto id=identity(folder.getFileName());VoiceRuntimeLock sampleLock("OpenStudio-voice-design-"+id);if(!sampleLock.enter(0))continue;const juce::ScopeGuard release{[&]{sampleLock.exit();}};
            try{samples.add(publicDesign(readDesignRecord(id)));}catch(...){auto issue=object();put(issue,"id",id);put(issue,"error","Incomplete or unreadable original voice sample. Delete it explicitly to free storage.");issues.add(issue);}
        }
        put(result,"samples",samples);put(result,"issues",issues);return result;
    }
    if(action=="speechDesignReferenceDescription")
    {
        const auto referenceId=identity(options["referenceId"]);VoiceRuntimeLock referenceLock("OpenStudio-voice-reference-"+referenceId);if(!referenceLock.enter(0))fail("Finish generation with this reference before loading its design.");const juce::ScopeGuard release{[&]{referenceLock.exit();}};
        const auto reference=readReference(references,referenceId);if(reference["rights"].toString()!="designed"||reference["sha256"]!=options["referenceHash"])fail("The original designed reference changed or is unavailable.");
        put(result,"referenceId",referenceId);put(result,"description",reference["designPrompt"]);put(result,"descriptionHash",reference["origin"]["descriptionHash"]);return result;
    }
    const auto id=identity(options["designId"]);VoiceRuntimeLock lock("OpenStudio-voice-design-"+id);if(!lock.enter(0))fail("This original voice sample is in use.");const juce::ScopeGuard unlock{[&]{lock.exit();}};
    if(action=="speechDesignDelete")
    {
        const auto folder=designSampleFolder(id);if(!folder.exists())fail("This original voice sample is already missing.");
        const bool audio=folder.getChildFile("audio.wav").deleteFile(),metadata=folder.getChildFile("sample.design").deleteFile();
        if(!audio||!metadata||!folder.deleteFile())fail("Stop sample preview before deleting the design sample.");
        return result;
    }
    const auto record=readDesignRecord(id);
    if(action=="speechDesignReadDescription"){put(result,"description",record["description"]);put(result,"text",record["text"]);put(result,"sample",publicDesign(record));return result;}
    if (action == "speechDesignRetainCue")
    {
        if (record["sha256"] != options["sampleSha256"] || record["descriptionHash"] != options["descriptionHash"]
            || record["text"] != options["text"] || record["language"].toString() != options.getProperty("language", "English").toString()) fail("The reviewed design or cue script changed.");
        const auto projectId = identity(options["projectId"].toString().removeCharacters("-"));
        const auto folder = base().getChildFile("retained-design-audio").getChildFile(projectId);
        const auto target = folder.getChildFile(id + ".wav");
        plain(folder); plain(target);
        VoiceRuntimeLock projectLock("OpenStudio-designed-cue-" + projectId);
        if (!projectLock.enter(0)) fail("Another original-voice take is being retained.");
        const juce::ScopeGuard release{[&]{projectLock.exit();}};
        if (!target.existsAsFile())
        {
            if (folder.createDirectory().failed() || folder.getNumberOfChildFiles(juce::File::findFiles,"*.wav") >= 128)
                fail("The project cannot retain another original-voice WAV.");
            juce::TemporaryFile staged(target);
            const auto source = designSampleFolder(id).getChildFile("audio.wav");
            if (!source.copyFileTo(staged.getFile()) || juce::SHA256(staged.getFile()).toHexString() != record["sha256"].toString()
                || !staged.overwriteTargetFileWithTemporary()) fail("The original-voice audio could not be retained.");
        }
        if (target.getSize() > 2 * 1024 * 1024 || juce::SHA256(target).toHexString() != record["sha256"].toString())
            fail("The retained original-voice audio changed.");
        put(result,"sample",publicDesign(record)); put(result,"filePath",target.getFullPathName());
        return result;
    }
    if(action=="speechDesignReference")
    {
        if(record["sha256"]!=options["sampleSha256"])fail("The selected original voice sample changed. Reload it before continuing.");
        auto origin=object();put(origin,"version",1);put(origin,"provider","qwen3-voice-design");put(origin,"modelRevision",designRevision);put(origin,"descriptionHash",record["descriptionHash"]);put(origin,"sampleSha256",record["sha256"]);put(origin,"designId",id);put(origin,"seed",42);put(origin,"sampleLanguage",record["language"]);put(origin,"scriptHash",record["scriptHash"]);
        auto reference=options.clone();put(reference,"filePath",designSampleFolder(id).getChildFile("audio.wav").getFullPathName());put(reference,"rights","designed");
        put(reference,"evidence","Original synthetic voice sample generated locally with Qwen3-TTS VoiceDesign, model revision "+juce::String(designRevision)+". Sample SHA-256: "+record["sha256"].toString());
        put(result,"reference",addReference(references,reference,origin,record["description"].toString()));return result;
    }
    fail("Unknown original voice design action.");
}
juce::var runVoiceDesign(const juce::String& mode,const juce::var& options,const juce::File& workspace,const std::atomic<bool>& cancelled)
{
    if(!cloneSupported||!ready())fail("Install Qwen3-TTS in AI Tools Setup first.");
    VoiceRuntimeLock runtimeLock("OpenStudio-voice-runtime");if(!runtimeLock.enter(0))fail("Another local speech setup or generation is running.");const juce::ScopeGuard releaseRuntime{[&]{runtimeLock.exit();}};
    const auto python=runtime().getChildFile(environmentPython).getFullPathName(),script=assets().getChildFile("voice_design.py").getFullPathName();
    if(mode=="speechDesignSetup")
    {
        if(!options["confirmed"].isBool()||!static_cast<bool>(options["confirmed"]))fail("Confirm the optional voice design model download explicitly.");
        const auto report = workspace.getChildFile("design-setup.json");
        return worker({python, "-I", "-B", script, "--setup", "--root", runtime().getFullPathName(),
                       "--result", report.getFullPathName()}, report, cancelled, speechSetupLimitMs);
    }
    if(mode!="speechVoiceDesign"||!designReady())fail("Install VoiceDesign in AI Tools Setup first.");
    // VoiceDesign expands a second checkpoint to FP32. Release the idle
    // synthesis child before loading it on memory-constrained desktops.
    retireInteractive();
    const auto description=text(options["description"],600).replace("\r\n","\n").replace("\r","\n"),sampleText=text(options["text"],160),label=text(options["label"],200);
    const auto language = options.getProperty("language", "English").toString();
    if (VoiceCloning::languageTag(language).isEmpty()) fail("Select a supported original voice language.");
    VoiceRuntimeLock admission("OpenStudio-voice-design-samples");if(!admission.enter(0))fail("Another original voice sample is being prepared.");const juce::ScopeGuard releaseAdmission{[&]{admission.exit();}};
    const auto root=base().getChildFile("design-samples");plain(root);if(root.createDirectory().failed())fail("Original voice sample storage could not be created.");if(root.findChildFiles(juce::File::findDirectories,false).size()>=16)fail("Delete a saved design sample before generating another (16 maximum).");
    const auto id=juce::Uuid().toString().removeCharacters("-");VoiceRuntimeLock sampleLock("OpenStudio-voice-design-"+id);if(!sampleLock.enter(0))fail("Original voice sample is in use.");const juce::ScopeGuard releaseSample{[&]{sampleLock.exit();}};const auto folder=designSampleFolder(id);if(folder.createDirectory().failed())fail("Original voice sample folder could not be prepared.");
    const auto input=folder.getChildFile("request.protected"),audio=folder.getChildFile("audio.wav"),report=folder.getChildFile("result.json"),metadata=folder.getChildFile("sample.design");bool published=false;
    const juce::ScopeGuard cleanup{[&]{input.deleteFile();report.deleteFile();if(!published){metadata.deleteFile();audio.deleteFile();folder.deleteFile();}}};
    auto request=object();put(request,"description",description);put(request,"text",sampleText);put(request,"language",language);put(request,"seed",42);
   #if JUCE_WINDOWS
    saveDesignRecord(input,request);
    const auto completed=worker({python,"-I", "-B",script,"--root",runtime().getFullPathName(),"--request",input.getFullPathName(),"--output",audio.getFullPathName(),"--result",report.getFullPathName()},report,cancelled,15*60*1000);
   #else
    const auto completed=privateSpeechWorker({python,"-I", "-B",script,"--root",runtime().getFullPathName(),
        "--output",audio.getFullPathName(),"--result",report.getFullPathName()},report,request,cancelled,15*60*1000);
   #endif
    if(completed["modelRevision"].toString()!=designRevision||completed["policy"].toString()!=designPolicy||!completed["endOfSpeech"].isBool()||!static_cast<bool>(completed["endOfSpeech"])||completed["language"].toString()!=language||static_cast<int>(completed["seed"])!=42)fail("The design worker did not confirm its captured model and complete sample.");
    plain(audio);auto stream=audio.createInputStream();juce::WavAudioFormat wav;std::unique_ptr<juce::AudioFormatReader> reader(stream?wav.createReaderFor(stream.release(),true):nullptr);
    if(!reader||reader->sampleRate!=24000||reader->numChannels!=1||reader->lengthInSamples<=0||reader->lengthInSamples>=480000||reader->lengthInSamples!=static_cast<juce::int64>(completed["frames"])||audio.getSize()>2*1024*1024)fail("The generated original voice sample is invalid or exceeds its duration bound.");
    auto record=object();put(record,"version",1);put(record,"id",id);put(record,"label",label);put(record,"description",description);put(record,"descriptionHash",transcriptHash(description));put(record,"text",sampleText);put(record,"language",language);put(record,"scriptHash",transcriptHash(sampleText));put(record,"sha256",juce::SHA256(audio).toHexString());put(record,"duration",static_cast<double>(reader->lengthInSamples)/24000);put(record,"sampleRate",24000);put(record,"createdAt",juce::Time::currentTimeMillis());put(record,"modelRevision",designRevision);put(record,"policy",designPolicy);put(record,"seed",42);put(record,"endOfSpeech",true);saveDesignRecord(metadata,record);published=true;
    auto result=object();put(result,"success",true);put(result,"sample",publicDesign(record));return result;
}
