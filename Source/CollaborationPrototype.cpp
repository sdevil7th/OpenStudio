#include <algorithm>
#include "CollaborationPrototype.h"
#include "OwnedChildProcess.h"
#include "ProtectedWorkerChannel.h"
#include "VoiceRuntimeLock.h"
#include "ProjectFileStore.h"
#include "RuntimeLocation.h"
#include <atomic>
#include <cmath>
#include <mutex>
#include <stdexcept>
#include <thread>
#if JUCE_WINDOWS
 #include <windows.h>
 #include "WindowsCollaborationIdentity.h"
#else
 #include <sys/file.h>
 #include <sys/stat.h>
 #include <fcntl.h>
 #include <unistd.h>
#endif

namespace
{
// Both identity setup and server startup can wait for the account credential
// store on a cold launch. Give each its own bound without retrying a write.
constexpr int hostSetupTimeoutMs = 60000;

juce::var object(){return juce::var(new juce::DynamicObject());}
void put(const juce::var& v,const char* key,const juce::var& value){v.getDynamicObject()->setProperty(key,value);}
[[noreturn]] void fail(const juce::String& error){throw std::runtime_error(error.toStdString());}
juce::String id(const juce::var& value){const auto result=value.toString();if(result.length()!=32||!result.containsOnly("0123456789abcdef"))fail("Invalid local collaboration identity.");return result;}
void plain(const juce::File& file)
{
    auto path=file;
    for(int i=0;i<64;++i){if(path.isSymbolicLink())fail("Linked collaboration storage is unsupported.");
#if JUCE_WINDOWS
        const auto flags=GetFileAttributesW(path.getFullPathName().toWideCharPointer());if(flags!=INVALID_FILE_ATTRIBUTES&&(flags&FILE_ATTRIBUTE_REPARSE_POINT)!=0)fail("Linked collaboration storage is unsupported.");
#endif
        const auto parent=path.getParentDirectory();if(parent==path)break;path=parent;}
}
juce::File assets()
{
    auto folder=OpenStudioRuntime::executableFile().getParentDirectory();
    for(int i=0;i<6;++i){for(const auto* relative:{"scripts","tools","Resources/scripts"}){const auto child=folder.getChildFile(relative);if(child.getChildFile("collaboration_client.py").existsAsFile())return child;}folder=folder.getParentDirectory();}
    fail("The packaged collaboration prototype helpers are missing. Rebuild/reinstall this app.");
}
juce::File python()
{
    juce::StringArray paths;
   #if JUCE_WINDOWS
    paths.addTokens(juce::SystemStats::getEnvironmentVariable("PATH",{}),";","\"");
    const juce::StringArray names{"python.exe","python3.exe"};
   #else
    paths.addTokens(juce::SystemStats::getEnvironmentVariable("PATH",{}),":","");
    paths.addArray({"/opt/homebrew/bin","/usr/local/bin","/usr/bin"});
    paths.add(juce::File::getSpecialLocation(juce::File::userHomeDirectory).getChildFile(".local/bin").getFullPathName());
    const juce::StringArray names{"python3","python3.14","python3.13","python3.12","python3.11"};
   #endif
    for(const auto& path: paths)
    {
        if (!juce::File::isAbsolutePath(path) || path.containsIgnoreCase("WindowsApps")) continue;
        for (const auto& name : names)
        {
            const auto file=juce::File(path).getChildFile(name);
            if (!file.existsAsFile()) continue;
            OwnedChildProcess probe;
            if (!probe.start({file.getFullPathName(),"-I","-B","-c","import sys,ssl,sqlite3;sys.exit(int(sys.version_info<(3,11)))"},0)) continue;
            const std::atomic<bool> running{true};
            if (probe.waitForProcessToFinish(3000,running) && probe.getExitCode()==0) return file;
            if (!probe.retirementConfirmed() && !probe.terminateAndWait(2000)) fail("Python capability check failed to stop.");
        }
    }
    fail("Install Python 3.11 or later with its standard TLS/SQLite modules, then restart OpenStudio. No system setup is performed automatically.");
}
juce::var inspect(const juce::var& options)
{
    auto result=object();put(result,"success",true);juce::Array<juce::var> files;
    const auto* paths=options["paths"].getArray();if(!paths||paths->size()>8)fail("Inspect at most eight explicitly selected WAV assets.");
    for(const auto& path:*paths)
    {
        auto info=object();put(info,"filePath",path);
        try
        {
            if(!path.isString()||!juce::File::isAbsolutePath(path.toString()))fail("The selected source needs an absolute local path.");
            const juce::File file(path.toString());plain(file);
            if(!file.existsAsFile()||file.getSize()>8*1024*1024)fail("The selected source is missing or exceeds 8 MiB.");
            const auto size=file.getSize();const auto modified=file.getLastModificationTime();
            auto input=file.createInputStream();if(!input)fail("The selected WAV cannot be opened.");juce::WavAudioFormat wav;
            std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(input.release(),true));
            if(!reader||!std::isfinite(reader->sampleRate)||reader->sampleRate<8000||reader->sampleRate>96000||reader->numChannels<1||reader->numChannels>2
               ||reader->usesFloatingPointData||(reader->bitsPerSample!=16&&reader->bitsPerSample!=24&&reader->bitsPerSample!=32)||reader->lengthInSamples<=0||reader->lengthInSamples>reader->sampleRate*30)fail(juce::String::fromUTF8("Use integer PCM16/24/32 mono/stereo WAV, 8–96 kHz, at most 30 seconds."));
            juce::AudioBuffer<float> block(static_cast<int>(reader->numChannels),4096);
            for(juce::int64 first=0;first<reader->lengthInSamples;first+=4096){const int n=static_cast<int>(std::min<juce::int64>(4096,reader->lengthInSamples-first));if(!reader->read(&block,0,n,first,true,true))fail("The selected WAV payload is incomplete.");}
            const auto hash=juce::SHA256(file).toHexString();if(file.getSize()!=size||file.getLastModificationTime()!=modified)fail("The selected WAV changed while being inspected.");
            put(info,"available",true);put(info,"sha256",hash);put(info,"bytes",size);put(info,"sampleRate",reader->sampleRate);put(info,"duration",static_cast<double>(reader->lengthInSamples)/reader->sampleRate);put(info,"error","");
        }
        catch(const std::exception& e){put(info,"available",false);put(info,"error",juce::String::fromUTF8(e.what()));}
        files.add(info);
    }
    put(result,"files",files);return result;
}

// An exclusive file handle is process-owned, unlike a Windows named mutex.
// Start/stop bridge jobs may run on different control-pool threads.
class HostLease
{
public:
    explicit HostLease(const juce::File& file)
    {
        plain(file);if(file.getParentDirectory().createDirectory().failed())fail("Host lease storage is unavailable.");
#if JUCE_WINDOWS
        handle=CreateFileW(file.getFullPathName().toWideCharPointer(),GENERIC_READ|GENERIC_WRITE|DELETE,0,nullptr,OPEN_ALWAYS,FILE_ATTRIBUTE_NORMAL|FILE_FLAG_DELETE_ON_CLOSE,nullptr);
        if(handle==INVALID_HANDLE_VALUE)fail("This host is already active or its lease cannot be acquired.");
#else
        handle=::open(file.getFullPathName().toRawUTF8(),O_RDWR|O_CREAT|O_NOFOLLOW|O_CLOEXEC|O_NONBLOCK,0600);
        struct stat metadata {};
        if(handle<0 || ::fstat(handle,&metadata)!=0 || !S_ISREG(metadata.st_mode) || metadata.st_uid!=::geteuid()
           || metadata.st_nlink!=1 || ::flock(handle,LOCK_EX|LOCK_NB)!=0)
        {
            if(handle>=0) ::close(handle);
            fail("This host is already active or its lease cannot be acquired.");
        }
#endif
    }
    ~HostLease(){
#if JUCE_WINDOWS
        if(handle!=INVALID_HANDLE_VALUE)CloseHandle(handle);
#else
        if(handle>=0) ::close(handle);
#endif
    }
private:
#if JUCE_WINDOWS
    HANDLE handle=INVALID_HANDLE_VALUE;
#else
    int handle=-1;
#endif
};

void retireStartupKey(const juce::File& folder)
{
    const auto key = folder.getChildFile("startup-key.pem");
    plain(key);
    if (!key.deleteFile()) fail("Cannot remove a temporary collaboration key. Check the private host directory.");
}

void removeUnpublishedHost(const juce::File& folder, bool createdHere, bool retirementFault)
{
    if (!createdHere || retirementFault || folder.isSymbolicLink()) return;
   #if JUCE_WINDOWS
    if (GetFileAttributesW(folder.getFullPathName().toWideCharPointer()) & FILE_ATTRIBUTE_REPARSE_POINT) return;
   #endif
    if (!folder.getChildFile("host.secret").exists()) folder.deleteRecursively();
}

class Instance
{
public:
    explicit Instance(juce::File directory):root(std::move(directory)){}
    ~Instance(){try{stop();}catch(...){}}
    void stop(){stopping.store(true);const std::lock_guard<std::mutex> guard(mutex);stopHost();}
    juce::var request(const juce::String& action,const juce::var& options)
    {
        const std::lock_guard<std::mutex> guard(mutex);if(stopping.load())fail("Collaboration is shutting down.");if(retirementFault)fail("A collaboration process did not retire. Restart the app before another request.");plain(root);
        if(action=="collabInspect")return inspect(options);
        if(action=="collabStop") {stopHost();auto result=object();put(result,"success",true);return result;}
        if(action=="collabHost"||action=="collabResume")
        {
            const auto hostId=action=="collabHost"?juce::Uuid().toString().removeCharacters("-"):id(options["hostId"]);
            if(server&&server->isRunning())fail("Stop this app's current local host before starting another.");
            stopHost();
            auto lease=std::make_unique<HostLease>(root.getChildFile("leases").getChildFile(hostId+".lock"));
            const auto folder=root.getChildFile("hosts").getChildFile(hostId);plain(folder);
            // Serialize the capacity check through publication of host.secret.
            // Interrupted first starts are invisible to the retained-host UI.
            std::unique_ptr<HostLease> provisioning;
            bool createdHere=false;
            const juce::ScopeGuard cleanup{[&]{
                removeUnpublishedHost(folder, createdHere, retirementFault);
            }};
            if(action=="collabHost")
            {
                provisioning=std::make_unique<HostLease>(root.getChildFile("leases/provision.lock"));
                int retained=0;
                for (const auto& host : root.getChildFile("hosts").findChildFiles(juce::File::findDirectories,false))
                    if (host.getChildFile("host.secret").existsAsFile() && ++retained>=8)
                        fail("Eight hosts are retained. Delete/forget an old room before starting another.");
                if(folder.exists())fail("This host directory already exists.");
#if JUCE_WINDOWS
                if (folder.getParentDirectory().createDirectory().failed())
                    fail("Cannot create the collaboration storage directory.");
                plain(folder);
                if (!OpenStudioCollaboration::WindowsIdentity::provision(
                        folder.getFullPathName().toWideCharPointer(), createdHere))
                    fail("Cannot create private localhost credentials. Check account permissions and local storage.");
#else
                if(folder.getParentDirectory().createDirectory().failed() || ::mkdir(folder.getFullPathName().toRawUTF8(),0700)!=0)
                    fail("Cannot create the private collaboration host directory.");
                createdHere=true;
                run({python().getFullPathName(),"-I", "-B",assets().getChildFile("collaboration_private.py").getFullPathName(),folder.getFullPathName()},hostSetupTimeoutMs);
                if(lastExit!=0)fail("Cannot create localhost credentials. Check the account keyring and /usr/bin/openssl.");
#endif
            }
            else if(!folder.getChildFile("host.secret").existsAsFile())fail("The retained host identity is missing.");
            retireStartupKey(folder);
            for (const auto* name : { "ready.json", "startup-error.json" })
            {
                const auto marker = folder.getChildFile(name);
                plain(marker);
                if (!marker.deleteFile()) fail("Cannot clear a previous collaboration startup marker.");
            }
            auto service=std::make_unique<ProtectedWorkerChannel>(ProtectedWorkerChannel::Purpose::collaboration);
            auto child=std::make_unique<OwnedChildProcess>();if(!service->start(*child,{python().getFullPathName(),"-I", "-B",assets().getChildFile("collaboration_server.py").getFullPathName(),"--root",folder.getFullPathName()},0))fail("The local TLS service could not start.");
            // The first launch also loads Python's TLS and SQLite modules and
            // persists the protected host identity before publishing readiness.
            const auto deadline = juce::Time::getMillisecondCounterHiRes() + hostSetupTimeoutMs;
            const auto ready = folder.getChildFile("ready.json");
            while (!stopping.load() && child->isRunning() && !ready.existsAsFile()
                   && juce::Time::getMillisecondCounterHiRes() < deadline)
                juce::Thread::sleep(20);

            const bool running = child->isRunning();
            if (!running || !ready.existsAsFile() || stopping.load())
            {
                if (!child->retirementConfirmed() && !child->terminateAndWait(2000))
                {
                    retirementFault = true;
                    fail("The local collaboration host did not stop. Restart OpenStudio before trying again.");
                }
                // A terminated worker may not have executed Python's finally block.
                // Both new and resumed hosts own this exact temporary file.
                retireStartupKey(folder);
                if (stopping.load()) fail("Collaboration is shutting down.");
                if (service->credentialAccessFailed())
                    fail("Allow OpenStudio to access the account credential store to open this host.");
                if (running)
                    fail("The local collaboration host timed out during startup. Check the saved hosts before trying again.");
                fail("The local TLS host could not start. Check Python/TLS and retained port/certificate validity.");
            }
            createdHere=false;
            provisioning.reset();
            serverChannel=std::move(service);server=std::move(child);hostLease=std::move(lease);activeHost=hostId;
            if(action=="collabResume"){auto result=object();put(result,"success",true);put(result,"hostId",hostId);return result;}
            auto input=options.clone();put(input,"hostId",hostId);put(input,"connectionId",juce::Uuid().toString().removeCharacters("-"));
            auto result=helper("collabCreate",input);put(result,"hostId",hostId);return result;
        }
        if(action=="collabForgetHost")
        {
            const auto host=id(options["hostId"]);if(host==activeHost&&server&&server->isRunning())fail("Stop this host before forgetting its deleted room.");
            HostLease lease(root.getChildFile("leases").getChildFile(host+".lock"));
            return helper(action,options);
        }
        auto input=options.clone();
        if(action=="collabJoin"||action=="collabOwner")put(input,"connectionId",juce::Uuid().toString().removeCharacters("-"));
        std::unique_ptr<VoiceRuntimeLock> lock;
        if(input.hasProperty("connectionId")){lock=std::make_unique<VoiceRuntimeLock>("OpenStudio-collaboration-client-"+id(input["connectionId"]));if(!lock->enter(0))fail("This retained connection is busy in another window. Recheck shortly.");}
        const juce::ScopeGuard release{[&]{if(lock)lock->exit();}};
        auto result=helper(action,input);
        if(action=="collabList"){put(result,"activeHost",activeHost);put(result,"hostRunning",server&&server->isRunning());}
        return result;
    }
private:
    void stopHost()
    {
        if(server){if(!server->terminateAndWait(3000)){retirementFault=true;fail("The collaboration host has not retired. Restart the app before starting another.");}server.reset();serverChannel.reset();}
        if (activeHost.isNotEmpty()) retireStartupKey(root.getChildFile("hosts").getChildFile(activeHost));
        hostLease.reset();activeHost.clear();
    }
    void run(const juce::StringArray& args,int timeoutMs)
    {
        ProtectedWorkerChannel service(ProtectedWorkerChannel::Purpose::collaboration);
        OwnedChildProcess child;if(!service.start(child,args,3))fail("The collaboration helper could not start.");const auto began=juce::Time::getMillisecondCounterHiRes();char discard[4096];
        while(child.isRunning())
        {
            for(int i=0;i<4;++i)if(child.readProcessOutput(discard,sizeof(discard))==0)break;
            if(stopping.load()||juce::Time::getMillisecondCounterHiRes()-began>timeoutMs){if(!child.terminateAndWait(2000)){retirementFault=true;fail("The collaboration worker has not retired. Restart the app.");}fail("Collaboration was interrupted/timed out. Its durable queue may contain an accepted edit; recheck before retrying.");}
            juce::Thread::sleep(20);
        }
        if(!child.retirementConfirmed()&&!child.terminateAndWait(2000)){retirementFault=true;fail("The collaboration worker tree has not retired.");}
        if (service.credentialAccessFailed())
            fail("Allow OpenStudio to access the account credential store for collaboration.");
        lastExit=child.getExitCode();
    }
    juce::var helper(const juce::String& action,const juce::var& options)
    {
        const auto folder=root.getChildFile("control").getChildFile(juce::Uuid().toString().removeCharacters("-"));plain(folder);if(folder.createDirectory().failed())fail("Collaboration control storage is unavailable.");
        const juce::ScopeGuard cleanup{[&]{folder.deleteRecursively();}};auto input=options.clone();put(input,"action",action);const auto json=juce::JSON::toString(input);
        if(json.getNumBytesAsUTF8()>262144||!ProjectFileStore::saveJsonDocument(folder.getChildFile("request.json"),json))fail("The collaboration request exceeds its storage bound.");
        run({python().getFullPathName(),"-I", "-B",assets().getChildFile("collaboration_client.py").getFullPathName(),"--root",root.getFullPathName(),"--request",folder.getChildFile("request.json").getFullPathName(),"--result",folder.getChildFile("result.json").getFullPathName()},25000);
        const auto output=folder.getChildFile("result.json");if(!output.existsAsFile()||output.getSize()>262144)fail("The collaboration helper returned no bounded result. Recheck the retained connection.");
        const auto result=juce::JSON::parse(output);if(lastExit!=0||!static_cast<bool>(result["success"]))fail(result["error"].toString().isNotEmpty()?result["error"].toString():"The collaboration request failed.");return result;
    }
    juce::File root;
    std::mutex mutex;
    std::atomic<bool> stopping{false};
    std::unique_ptr<ProtectedWorkerChannel> serverChannel;
    std::unique_ptr<OwnedChildProcess> server;
    std::unique_ptr<HostLease> hostLease;
    juce::String activeHost;
    juce::uint32 lastExit=0;
    bool retirementFault=false;
};
Instance& instance(){static Instance value(juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory).getChildFile("OpenStudio/CollaborationPrototype"));return value;}
}
juce::var CollaborationPrototype::request(const juce::String& action,const juce::var& options)
{
    try{return instance().request(action,options);}catch(const std::exception& e){auto result=object();put(result,"success",false);put(result,"error",juce::String::fromUTF8(e.what()));return result;}
}
void CollaborationPrototype::shutdown(){try{instance().stop();}catch(...){}}

juce::var CollaborationPrototype::regression(const juce::File& directory)
{
    auto result=object();juce::Array<juce::var> checks;bool pass=true;
    const auto check=[&](const char* name,bool ok){auto item=object();put(item,"name",name);put(item,"pass",ok);checks.add(item);pass=pass&&ok;auto progress=object();put(progress,"checks",checks);ProjectFileStore::saveJsonDocument(directory.getChildFile("progress.json"),juce::JSON::toString(progress));};
    const auto rejects=[](const std::function<void()>& fn){try{fn();return false;}catch(...){return true;}};
    try
    {
        if(directory.exists())fail("Use a fresh collaboration regression directory.");
        directory.createDirectory();
        const auto interrupted = directory.getChildFile("interrupted");
        if (interrupted.createDirectory().failed() || !interrupted.getChildFile("startup-key.pem").replaceWithText("fixture"))
            fail("Could not stage interrupted host.");
        removeUnpublishedHost(interrupted, true, true);
        check("collab_uncertain_retirement_preserves_directory", interrupted.isDirectory());
        retireStartupKey(interrupted);
        check("collab_retired_worker_key_removed", !interrupted.getChildFile("startup-key.pem").exists());
        removeUnpublishedHost(interrupted, true, false);
        check("collab_failed_first_start_removed", !interrupted.exists());
        const auto source=directory.getChildFile("original.wav");std::unique_ptr<juce::OutputStream> stream=source.createOutputStream();juce::WavAudioFormat wav;
        auto writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(16000).withNumChannels(1).withBitsPerSample(16));
        if(!writer)fail("Could not create the owned media fixture.");
        juce::AudioBuffer<float> audio(1,16000);for(int i=0;i<16000;++i)audio.setSample(0,i,.2f*static_cast<float>(std::sin(juce::MathConstants<double>::twoPi*220*i/16000)));
        if(!writer->writeFromAudioSampleBuffer(audio,0,16000))fail("Could not write the media fixture.");
        writer.reset();const auto hash=juce::SHA256(source).toHexString();
        Instance owner(directory.getChildFile("owner"));auto guest=std::make_unique<Instance>(directory.getChildFile("guest"));
        for (int i=0;i<8;++i)
            directory.getChildFile("owner/hosts").getChildFile(juce::Uuid().toString()).createDirectory();
        const auto options=[](const char* key,const juce::var& value){auto result=object();put(result,key,value);return result;};
        auto inspectOptions=object();put(inspectOptions,"paths",juce::Array<juce::var>{source.getFullPathName(),directory.getChildFile("missing.wav").getFullPathName()});
        const auto inspected=owner.request("collabInspect",inspectOptions);check("collab_native_media_hash_and_missing_state",inspected["files"][0]["sha256"].toString()==hash&&!static_cast<bool>(inspected["files"][1]["available"]));
        auto base=juce::JSON::parse(R"({"version":1,"projectId":"native-project","markers":[{"id":"marker","time":1,"name":"Start"}],"clips":[{"id":"clip","trackId":"track","start":0,"duration":1,"offset":0,"name":"Audio"}]})");put(base["clips"][0],"asset",hash);
        auto host=object();put(host,"base",base);put(host,"author","Owner native QA");juce::var state;std::exception_ptr startError;
        std::thread start([&]{try{state=owner.request("collabHost",host);}catch(...){startError=std::current_exception();}});start.join();if(startError)std::rethrow_exception(startError);
        const auto ownerId=state["connectionId"].toString(),hostId=state["hostId"].toString();
        const auto identity = directory.getChildFile("owner/hosts").getChildFile(hostId);
        const auto certificate = identity.getChildFile("cert.pem");
        const auto certificateHash = juce::SHA256(certificate).toHexString();
       #if JUCE_WINDOWS
        const auto sealedKey = identity.getChildFile("key.dpapi");
        const auto keyHash = juce::SHA256(sealedKey).toHexString();
        check("collab_protected_key_only", sealedKey.getSize() > 0 && !identity.getChildFile("startup-key.pem").exists());
       #endif
        check("collab_interrupted_setups_do_not_exhaust_host_limit",hostId.isNotEmpty());
        check("collab_real_native_host_and_verified_tls",state["snapshot"]["role"].toString()=="owner"&&static_cast<int>(state["snapshot"]["revision"])==0);
        check("collab_tokens_do_not_enter_public_state",!juce::JSON::toString(state).contains("\"token\"")&&!juce::JSON::toString(state).contains("BEGIN CERTIFICATE"));
        auto own=options("connectionId",ownerId);auto invitation=own.clone();const auto invite=directory.getChildFile("private-editor.oscollab");put(invitation,"filePath",invite.getFullPathName());put(invitation,"role","editor");put(invitation,"author","Editor native QA");owner.request("collabInvite",invitation);
        auto join=options("invitePath",invite.getFullPathName());auto peer=guest->request("collabJoin",join);const auto guestId=peer["connectionId"].toString(),memberId=peer["snapshot"]["memberId"].toString();auto theirs=options("connectionId",guestId);
        check("collab_second_real_client_joins_editor_role",peer["snapshot"]["role"].toString()=="editor"&&peer["snapshot"]["roomId"]==state["snapshot"]["roomId"]);
        const auto operation=[](int version,double time){auto op=juce::JSON::parse(R"({"kind":"set","target":"marker","changes":{"time":2,"name":"Moved"}})");put(op,"id",juce::Uuid().toString().removeCharacters("-"));put(op,"expectedVersion",version);put(op["changes"],"time",time);return op;};
        const auto queue=[&](Instance& client,const juce::var& connection,const juce::var& op){auto request=connection.clone();put(request,"operation",op);return client.request("collabQueue",request);};
        const auto first=operation(0,2);state=queue(owner,own,first);check("collab_first_edit_has_ordered_ack",static_cast<int>(state["snapshot"]["revision"])==1&&state["pending"].size()==0);
        state=queue(owner,own,first);check("collab_duplicate_delivery_is_idempotent",static_cast<int>(state["snapshot"]["revision"])==1&&state["pending"].size()==0);
        peer=queue(*guest,theirs,operation(0,3));check("collab_same_object_conflict_retains_request",peer["pending"].size()==1&&peer["conflict"].toString().isNotEmpty()&&static_cast<int>(peer["snapshot"]["revision"])==1);
        auto discard=theirs.clone();put(discard,"operationId",peer["pending"][0]["id"]);guest->request("collabDiscard",discard);const auto second=operation(1,4);peer=queue(*guest,theirs,second);
        check("collab_reviewed_conflict_can_be_resubmitted",static_cast<int>(peer["snapshot"]["revision"])==2);
        auto undo=object();put(undo,"kind","undo");put(undo,"id",juce::Uuid().toString().removeCharacters("-"));put(undo,"undoId",first["id"]);put(undo,"expectedVersion",2);
        state=queue(owner,own,undo);check("collab_author_undo_does_not_erase_later_peer_edit",state["pending"].size()==1&&state["conflict"].toString().isNotEmpty());auto drop=own.clone();put(drop,"operationId",undo["id"]);owner.request("collabDiscard",drop);
        put(undo,"id",juce::Uuid().toString().removeCharacters("-"));put(undo,"undoId",second["id"]);peer=queue(*guest,theirs,undo);check("collab_peer_can_undo_own_current_edit",static_cast<int>(peer["snapshot"]["revision"])==3&&peer["pending"].size()==0);
        owner.request("collabStop",{});peer=queue(*guest,theirs,operation(3,6));check("collab_offline_edit_is_durably_retained",peer["status"].toString()=="offline"&&peer["pending"].size()==1);
        guest.reset();guest=std::make_unique<Instance>(directory.getChildFile("guest"));peer=guest->request("collabPoll",theirs);check("collab_client_restart_retains_queue",peer["pending"].size()==1);
       #if JUCE_WINDOWS
        // Hold the stale marker open without delete sharing. It must never
        // be interpreted as readiness for a new process.
        {
            const auto marker = identity.getChildFile("ready.json");
            HANDLE lock = CreateFileW(marker.getFullPathName().toWideCharPointer(), GENERIC_READ,
                                      FILE_SHARE_READ, nullptr, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
            if (lock == INVALID_HANDLE_VALUE) fail("Could not hold test readiness marker.");
            const juce::ScopeGuard release{[&] { CloseHandle(lock); }};
            check("collab_locked_ready_marker_blocks_resume",
                  rejects([&]{owner.request("collabResume", options("hostId",hostId));}));
        }
        // Only damage the synthetic host, then put back the original protected key.
        const auto held = identity.getChildFile("held.dpapi");
        if (!sealedKey.moveFileTo(held)) fail("Could not prepare missing-key regression.");
        const bool refused = rejects([&]{owner.request("collabResume", options("hostId",hostId));});
        check("collab_failed_resume_preserves_identity", refused && !sealedKey.exists()
            && identity.getChildFile("host.secret").existsAsFile() && !identity.getChildFile("startup-key.pem").exists());
        if (!held.moveFileTo(sealedKey)) fail("Could not restore the regression key.");
       #endif
        owner.request("collabResume",options("hostId",hostId));peer=guest->request("collabPoll",theirs);check("collab_host_restart_replays_once",peer["pending"].size()==0&&static_cast<int>(peer["snapshot"]["revision"])==4);
        check("collab_resume_preserves_certificate", certificate.existsAsFile()
            && juce::SHA256(certificate).toHexString() == certificateHash);
       #if JUCE_WINDOWS
        check("collab_resume_preserves_key", juce::SHA256(sealedKey).toHexString() == keyHash
            && !identity.getChildFile("startup-key.pem").exists());
       #endif
        auto upload=own.clone();put(upload,"filePath",source.getFullPathName());put(upload,"asset",hash);state=owner.request("collabUpload",upload);check("collab_explicit_content_addressed_media_upload",state["snapshot"]["media"].size()==1&&static_cast<bool>(state["snapshot"]["media"][0]["available"]));
        auto download=theirs.clone();put(download,"asset",hash);const auto retained=guest->request("collabDownload",download);check("collab_download_is_hash_verified",juce::SHA256(juce::File(retained["filePath"].toString())).toHexString()==hash);
        const auto serverMedia=directory.getChildFile("owner/hosts").getChildFile(hostId).getChildFile("assets").getChildFile(hash+".wav");juce::MemoryBlock original;if(!serverMedia.loadFileAsData(original)||original.getSize()<44)fail("The owned media corruption fixture could not be loaded.");auto damaged=original;static_cast<char*>(damaged.getData())[damaged.getSize()-1]^=1;
        auto tamper=serverMedia.createOutputStream();bool changed=tamper&&tamper->setPosition(static_cast<juce::int64>(damaged.getSize()-1))&&tamper->writeByte(static_cast<const char*>(damaged.getData())[damaged.getSize()-1]);if(tamper){tamper->flush();changed=changed&&tamper->getStatus().wasOk();tamper.reset();}auto corruption=object();put(corruption,"writeSucceeded",changed);put(corruption,"expected",hash);put(corruption,"actual",juce::SHA256(serverMedia).toHexString());put(result,"mediaCorruptionFixture",corruption);
        check("collab_corruption_fixture_changed_real_media",changed&&juce::SHA256(serverMedia).toHexString()!=hash);
        check("collab_changed_uploaded_media_is_rejected",rejects([&]{guest->request("collabDownload",download);}));serverMedia.replaceWithData(original.getData(),original.getSize());
        auto revoke=own.clone();put(revoke,"memberId",memberId);owner.request("collabRevoke",revoke);peer=guest->request("collabPoll",theirs);check("collab_revocation_prevents_further_access",peer["status"].toString()=="revoked");check("collab_revoked_member_cannot_queue",rejects([&]{queue(*guest,theirs,operation(4,7));}));
        auto viewerInvite=invitation.clone();const auto viewerPath=directory.getChildFile("private-viewer.oscollab");put(viewerInvite,"filePath",viewerPath.getFullPathName());put(viewerInvite,"role","viewer");owner.request("collabInvite",viewerInvite);
        Instance viewer(directory.getChildFile("viewer"));auto viewerState=viewer.request("collabJoin",options("invitePath",viewerPath.getFullPathName()));const auto viewerConnection=options("connectionId",viewerState["connectionId"]);
        check("collab_viewer_permissions_are_native_enforced",viewerState["snapshot"]["role"].toString()=="viewer"&&rejects([&]{queue(viewer,viewerConnection,operation(4,8));}));
        owner.request("collabDelete",own);viewerState=viewer.request("collabPoll",viewerConnection);check("collab_deletion_invalidates_members_and_owned_media",viewerState["status"].toString()=="deleted"&&!serverMedia.existsAsFile());
        check("collab_deletion_preserves_original_and_retained_audio",juce::SHA256(source).toHexString()==hash&&juce::SHA256(juce::File(retained["filePath"].toString())).toHexString()==hash);
        owner.request("collabStop",{});owner.request("collabForgetHost",options("hostId",hostId));check("collab_deleted_stopped_host_can_be_removed",!directory.getChildFile("owner/hosts").getChildFile(hostId).exists());
        guest->request("collabForget",theirs);check("collab_local_connection_can_be_forgotten",!directory.getChildFile("guest/clients").getChildFile(guestId+".secret").exists());
        put(result,"deadlineQualification","pending");put(result,"hardware","not_asserted");put(result,"productionService","no_go");
    }
    catch(const std::exception& e){put(result,"error",juce::String::fromUTF8(e.what()));pass=false;}
    put(result,"checks",checks);put(result,"overallPass",pass);return result;
}
