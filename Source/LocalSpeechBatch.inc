// Durable immutable cue/control snapshots. No automatic project edits or retry.
juce::File batchFile(const juce::File& root,const juce::var& options)
{
    const auto directory=projectFolder(root,options).getChildFile("batches");if(directory.isSymbolicLink())fail("Linked speech batch storage is unsupported.");
    const auto file=directory.getChildFile(identity(options["batchId"])+".json");if(file.isSymbolicLink())fail("Linked speech batch files are unsupported.");return file;
}
void saveBatch(const juce::File& file,const juce::var& batch)
{
    if(file.getParentDirectory().createDirectory().failed())fail("Speech batch storage could not be created.");
    if(!ProjectFileStore::saveJsonDocument(file,juce::JSON::toString(batch)))fail("Speech batch journal could not be saved. Recheck before resuming.");
}
juce::var readBatch(const juce::File& root,const juce::var& options)
{
    const auto file=batchFile(root,options);if(!file.existsAsFile()||file.getSize()>2*1024*1024)fail("Speech batch is missing or oversized.");
    auto batch=juce::JSON::parse(file);
    if(!batch.isObject()||static_cast<int>(batch["version"])!=1||batch["projectId"].toString()!=identity(options["projectId"])||batch["batchId"].toString()!=identity(options["batchId"])
       ||!batch["entries"].isArray()||batch["entries"].size()<1||batch["entries"].size()>16)fail("Invalid speech batch identity.");
    juce::StringArray requests;
    for(const auto& entry:*batch["entries"].getArray())
    {
        const auto& request=entry["options"];const auto id=identity(request["requestId"]);
        if(requests.contains(id)||request["projectId"].toString()!=batch["projectId"].toString()||!entry["snapshot"].isObject()
           ||!juce::StringArray{"queued","running","done","error","cancelled","interrupted"}.contains(entry["state"].toString()))fail("Invalid speech batch request.");
        requests.add(id);
    }
    return batch;
}
void verifyBatchJob(const juce::var& request,const juce::var& job)
{
    for(const auto* key:{"requestId","projectId","provider","text","voiceId","rate","pitch","language"})
        if(request.hasProperty(key)&&job[key]!=request[key])fail("The retained batch result does not match its captured controls.");
    if(juce::JSON::toString(captureSpeechCue(request["cue"]))!=juce::JSON::toString(job["cue"]))fail("The retained batch result belongs to another cue snapshot.");
    const auto script=speechScript(request["script"],request["text"].toString(),request["provider"].toString());
    if(juce::JSON::toString(script)!=juce::JSON::toString(job["script"]))fail("The retained batch result has different pronunciation controls.");
    const auto provider=request["provider"].toString();
    if(SpeechCloneProvider::isClone(provider)&&(request["referenceHash"]!=job["clone"]["sha256"]||request["referenceId"]!=job["clone"]["id"]
        ||request.getProperty("transcriptRevision",0).toString()!=job["clone"]["transcript"].getProperty("revision",0).toString()))fail("The retained batch result has different reference controls.");
    if(SpeechCloneProvider::indic(provider)!=nullptr&&request["modelRevision"]!=job["modelRevision"])fail("The retained batch result uses another speech model revision.");
}
juce::var batchLibraryAt(const juce::File& root,const juce::String& action,const juce::var& options)
{
    auto result=object();put(result,"success",true);
    if(action=="speechBatchList")
    {
        const auto directory=projectFolder(root,options).getChildFile("batches");if(directory.isSymbolicLink())fail("Linked batch storage is unsupported.");
        const auto files=directory.findChildFiles(juce::File::findFiles,false,"*.json");if(files.size()>32)fail("Speech batch storage exceeds 32 journals.");
        juce::Array<juce::var> batches;for(const auto& file:files){auto item=object();put(item,"batchId",file.getFileNameWithoutExtension());put(item,"modifiedAt",file.getLastModificationTime().toMilliseconds());
        if(!file.isSymbolicLink() && file.getSize()<2*1024*1024){const auto header=juce::JSON::parse(file);for(const auto* key:{"groupId","groupIndex","groupCount"})if(header.hasProperty(key))put(item,key,header[key]);}batches.add(item);}put(result,"batches",batches);return result;
    }
    const auto file=batchFile(root,options);
    juce::InterProcessLock lock("OpenStudio-speech-batch-"+identity(options["batchId"]));if(!lock.enter(0))fail("Finish or cancel the running batch before changing or inspecting its journal.");const juce::ScopeGuard unlock{[&]{lock.exit();}};
    if(action=="speechBatchCreate")
    {
        if(file.exists())fail("This speech batch already exists.");
        juce::InterProcessLock admission("OpenStudio-speech-batches-"+identity(options["projectId"]));if(!admission.enter(0))fail("Another app is preparing a speech batch.");const juce::ScopeGuard releaseAdmission{[&]{admission.exit();}};
        if(file.getParentDirectory().findChildFiles(juce::File::findFiles,false,"*.json").size()>=32)fail("This project has 32 speech batches; forget a completed journal first.");
        if(!options["entries"].isArray()||options["entries"].size()<1||options["entries"].size()>16)fail(juce::String::fromUTF8("Choose 1–16 saved cues for a batch."));
        auto batch=object();put(batch,"version",1);put(batch,"batchId",identity(options["batchId"]));put(batch,"projectId",identity(options["projectId"]));put(batch,"createdAt",juce::Time::currentTimeMillis());juce::Array<juce::var> entries;
        if(options.hasProperty("groupId")){
            const int index=static_cast<int>(options["groupIndex"]),count=static_cast<int>(options["groupCount"]);
            if(count<1||count>128||index<0||index>=count)fail("Invalid scene group.");
            put(batch,"groupId",identity(options["groupId"]));put(batch,"groupIndex",index);put(batch,"groupCount",count);
        }
        for(const auto& source:*options["entries"].getArray())
        {
            const auto raw=source["options"];if(!raw.isObject()||!source["snapshot"].isObject())fail("Invalid saved batch controls.");
            const auto provider=raw["provider"].toString();if(provider!="windows-local"&&!SpeechCloneProvider::isClone(provider))fail("Unsupported batch speech provider.");
            if(const auto* pack=SpeechCloneProvider::indic(provider))
                if(raw["modelRevision"].toString()!=pack->revision||VoiceCloning::languageTag(provider,raw["language"].toString()).isEmpty())
                    fail("Review the selected model revision and output language before preparing the batch.");
            auto request=object();for(const auto* key:{"provider","cue","text","voiceId","rate","pitch","language","referenceId","referenceHash","transcriptRevision","script","modelRevision"})if(raw.hasProperty(key))put(request,key,raw[key].clone());
            put(request,"projectId",batch["projectId"]);put(request,"requestId",juce::Uuid().toString());
            if(request["text"].toString().trim().isEmpty()||request["text"].toString().length()>SpeechCloneProvider::textLimit(provider)||request["cue"]["kind"].toString()!="speech")fail("Batch cues exceed this provider's phrase limit. Split long cues first.");
            auto entry=object();put(entry,"options",request);put(entry,"snapshot",source["snapshot"].clone());put(entry,"state","queued");put(entry,"error","");entries.add(entry);
        }
        put(batch,"entries",entries);if(juce::JSON::toString(batch).getNumBytesAsUTF8()>2*1024*1024)fail("Speech batch is oversized.");saveBatch(file,batch);put(result,"batch",batch);return result;
    }
    auto batch=readBatch(root,options);
    if(action=="speechBatchForget"){if(!file.deleteFile())fail("Could not forget speech batch journal.");return result;}
    if(action=="speechBatchRetry")
    {
        bool changed=false;for(auto& entry:*batch["entries"].getArray())if(entry["state"].toString()!="done"&&entry["state"].toString()!="queued")
        {
            const auto request=entry["options"];const auto folder=jobFolder(root,request);
            if(folder.getChildFile("job.json").existsAsFile())
            {
                const auto existing=reconcile(folder,read(folder,identity(request["projectId"])),false);
                if(existing["state"].toString()=="running")fail("This speech request is still running; cancel or wait before retrying.");
                if(existing["state"].toString()=="done"||existing["state"].toString()=="recovered"){auto verified=existing.clone();probe(folder.getChildFile("audio.wav"),verified);verifyBatchJob(request,verified);put(entry,"state","done");put(entry,"error","");changed=true;continue;}
            }
            auto retry=request.clone();put(retry,"requestId",juce::Uuid().toString());put(entry,"options",retry);put(entry,"state","queued");put(entry,"error","");changed=true;
        }
        if(changed)saveBatch(file,batch);
    }
    else if(action!="speechBatchGet")fail("Unknown speech batch action.");
    put(result,"batch",batch);return result;
}
juce::var runBatchAt(const juce::File& root,const juce::var& options,const std::atomic<bool>& cancelled)
{
    const auto file=batchFile(root,options);juce::InterProcessLock lock("OpenStudio-speech-batch-"+identity(options["batchId"]));
    if(!lock.enter(0))fail("This speech batch is running in another app instance.");const juce::ScopeGuard unlock{[&]{lock.exit();}};
    auto batch=readBatch(root,options);
    // Require the reviewed complete snapshot again. No hidden resume into changed cues.
    if(juce::JSON::toString(options["entries"])!=juce::JSON::toString(batch["entries"]))fail("Speech batch changed since review; inspect it again.");
    std::unique_ptr<VoiceCloning::BatchSession> cloneSession;
    juce::String warmProvider;
    for(auto& entry:*batch["entries"].getArray())
    {
        if(cancelled.load())break;
        const auto request=entry["options"];const auto folder=jobFolder(root,request);const auto state=entry["state"].toString();
        if(folder.getChildFile("job.json").existsAsFile())
        {
            auto existing=reconcile(folder,read(folder,identity(request["projectId"])),false);
            if(existing["state"].toString()=="done"||existing["state"].toString()=="recovered")
            {probe(folder.getChildFile("audio.wav"),existing);verifyBatchJob(request,existing);put(entry,"state","done");put(entry,"error","");saveBatch(file,batch);continue;}
            put(entry,"state",existing["state"]);put(entry,"error","Inspect the retained request, then explicitly prepare a retry for unfinished cues.");saveBatch(file,batch);break;
        }
        if(state=="done")fail("A completed batch request journal is missing; inspect retained media before continuing.");
        if(state!="queued"&&state!="running")break;
        put(entry,"state","running");saveBatch(file,batch);
        try
        {
            const auto provider=request["provider"].toString();
            if(cloneSession && warmProvider!=provider)
            {
                cloneSession->finish();
                cloneSession.reset();
            }
            if(SpeechCloneProvider::isClone(provider) && !cloneSession)
            {
                cloneSession=std::make_unique<VoiceCloning::BatchSession>(folder.getParentDirectory(),provider);
                warmProvider=provider;
            }
            const auto completed=synthesizeAt(root,request,cancelled,cloneSession.get());
            if(!static_cast<bool>(completed["success"]))fail("Batch request did not complete.");
            put(entry,"state","done");put(entry,"error","");saveBatch(file,batch);
        }
        catch(...){put(entry,"state",cancelled.load()?"cancelled":"error");put(entry,"error","Speech request stopped. Inspect speech history before explicitly preparing a retry.");saveBatch(file,batch);throw;}
    }
    if(cloneSession)cloneSession->finish();
    auto result=object();put(result,"success",true);put(result,"batch",batch);return result;
}
