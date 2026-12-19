#include "DurableRenderQueue.h"
#include "AudioEngine.h"
#include "ProjectFileStore.h"
#include "ProjectMedia.h"
#include "ProjectTabSession.h"
#include "RenderMetadata.h"
#include "JsonEnvelope.h"
#include "FFmpegLocator.h"
#include <filesystem>
#include <set>
#include <map>

namespace {
constexpr juce::int64 GiB = 1024LL*1024*1024, mediaLimit = 2*GiB, totalLimit = 8*GiB;
constexpr size_t documentLimit = 16u*1024*1024;
juce::var object() { return juce::var(new juce::DynamicObject()); }
void put(juce::var& v, const juce::Identifier& k, const juce::var& x) { v.getDynamicObject()->setProperty(k,x); }
[[noreturn]] void fail(const juce::String& message) { throw message; }
juce::String id(const juce::var& value) {
    const auto s=value.toString();
    if(s.length()!=36 || !s.containsOnly("0123456789abcdef-")) fail("Invalid render job identity."); return s;
}
juce::String hash(const juce::File& file) {
    if(!file.existsAsFile()||file.isSymbolicLink()) fail("Missing or unsafe dependency: "+file.getFullPathName());
    const auto size=file.getSize(), time=file.getLastModificationTime().toMilliseconds();
    auto stream=file.createInputStream();if(!stream)fail("Cannot read dependency: "+file.getFullPathName());
    const auto result=juce::SHA256(*stream).toHexString();
    if(stream->getPosition()!=size||size!=file.getSize()||time!=file.getLastModificationTime().toMilliseconds())fail("Dependency changed while hashing: "+file.getFullPathName());
    return result;
}
juce::String appHash() {
    static const auto fingerprint=hash(juce::File::getSpecialLocation(juce::File::currentExecutableFile));return fingerprint;
}
void save(const juce::File& dir,const juce::var& job) {
    const auto json=juce::JSON::toString(job);
    if(json.getNumBytesAsUTF8()>4*1024*1024)fail("Queue manifest exceeds its 4 MiB bound.");
    const auto result=ProjectFileStore::saveJsonDocument(dir.getChildFile("job.json"),json);
    if(result.failed())fail("Render queue checkpoint failed: "+result.getErrorMessage());
}
juce::var read(const juce::File& dir) {
    const auto file=dir.getChildFile("job.json");
    if(dir.isSymbolicLink()||file.isSymbolicLink()||!file.existsAsFile()||file.getSize()>4*1024*1024)fail("Unreadable render queue entry: "+dir.getFileName());
    const auto json=file.loadFileAsString();if(!hasBoundedJsonEnvelope(json,4*1024*1024))fail("Invalid render queue entry.");
    const auto job=juce::JSON::parse(json);
    const auto* plans=job["plans"].getArray();const auto* deps=job["dependencies"].getArray();
    if(!job.isObject()||static_cast<int>(job["version"])!=1||id(job["id"])!=dir.getFileName()||!job["options"].isObject()
       ||!plans||plans->isEmpty()||plans->size()>64||!deps||deps->size()>12000||!job["completed"].isArray()||job["completed"].size()>128
       ||!juce::StringArray{"pending","rendering","done","error","interrupted","cancelled"}.contains(job["status"].toString()))fail("Invalid render queue schema.");
    return job;
}
juce::Array<juce::File> directories(const juce::File& root) {
    auto dirs=root.findChildFiles(juce::File::findDirectories,false);
    for(int i=dirs.size();--i>=0;)if(dirs[i].getFileName().startsWith(".creating-")||dirs[i].getFileName().startsWith(".removing-"))dirs.remove(i);
    if(dirs.size()>8)fail("Render queue has more than eight retained jobs; its files were kept for recovery.");return dirs;
}
juce::var summary(const juce::var& job) {
    auto r=object();for(const auto* key:{"id","options","status","error","createdAt","projectName","warnings"})put(r,key,job[key]);
    put(r,"durable",true);juce::Array<juce::var> files;
    if(const auto* completed=job["completed"].getArray())for(const auto& output:*completed)if(output["state"].toString()=="done")files.add(output["path"]);
    put(r,"completedFiles",files);int outputs=0;for(const auto& plan:*job["plans"].getArray())outputs+=plan["outputs"].size();put(r,"outputCount",outputs);return r;
}
juce::File contained(const juce::File& dir,const juce::String& path) {
    if(path.isEmpty()||juce::File::isAbsolutePath(path)||path.contains("..")||path.containsChar(':'))fail("Unsafe queued resource path.");
    const auto file=dir.getChildFile(path);if(!file.isAChildOf(dir)||file.isSymbolicLink())fail("Queued resource escaped its owner.");return file;
}
void removeWork(const juce::File& dir) {
    const auto work=dir.getChildFile("work");if(work.isAChildOf(dir)&&!work.isSymbolicLink())work.deleteRecursively();
}
void cleanStagedOutputs(const juce::var& job) {
    for(const auto& entry:*job["completed"].getArray()) {
        const auto path=entry["stage"].toString();if(path.isEmpty()||!juce::File::isAbsolutePath(path))continue;
        const juce::File stage(path),target(entry["path"].toString());
        if(stage.getParentDirectory()==target.getParentDirectory()&&stage.getFileName().startsWith(".openstudio-render-"+job["id"].toString()+"-")&&!stage.isSymbolicLink())stage.deleteFile();
    }
}
bool reconcilePublications(juce::var& job) {
    bool changed=false;
    for(auto& out:*job["completed"].getArray())if(out["state"].toString()=="publishing") {
        const juce::File file(out["path"].toString());
        if(file.existsAsFile()&&hash(file)==out["sha256"].toString())put(out,"state","done");
        else put(out,"state","unpublished");changed=true;
    }
    return changed;
}
juce::StringArray bundleMembers(const juce::File& directory) {
    if(!directory.isDirectory()||directory.isSymbolicLink())fail("Missing or unsafe plugin bundle.");
    juce::StringArray members;juce::int64 bytes=0;
    for(const auto& item:juce::RangedDirectoryIterator(directory,true,"*",juce::File::findFiles|juce::File::findDirectories,juce::File::FollowSymlinks::no)){
        const auto file=item.getFile();if(file.isSymbolicLink())fail("Symlink plugin bundle resources are outside this queue slice.");
        if(file.isDirectory())continue;
        if(members.size()>=2048||(bytes+=file.getSize())>512*1024*1024)fail("Plugin bundle exceeds fingerprint limits.");
        members.add(file.getRelativePathFrom(directory));
    }
    members.sort(false);if(members.isEmpty())fail("Empty plugin bundle.");return members;
}
void validate(const juce::File& dir,const juce::var& job) {
    if(job["appSha256"].toString()!=appHash())fail("OpenStudio changed since this job was captured. Keep its outputs and create a new job with this build.");
    const auto project=contained(dir,job["project"].toString());
    if(hash(project)!=job["projectSha256"].toString())fail("The captured project is missing or changed. Create a new job.");
    for(const auto& dep:*job["dependencies"].getArray()) {
        const auto file=static_cast<bool>(dep["managed"])?contained(dir,dep["path"].toString()):juce::File(dep["path"].toString());
        if(dep["kind"].toString()=="bundle"){
            juce::StringArray expected;if(const auto* entries=dep["members"].getArray())for(const auto& entry:*entries)expected.add(entry.toString());
            if(bundleMembers(file)!=expected)fail("Plugin bundle contents changed: "+file.getFullPathName());continue;
        }
        if(!juce::File::isAbsolutePath(file.getFullPathName())||hash(file)!=dep["sha256"].toString())fail("Queued media/plugin dependency changed: "+file.getFullPathName());
    }
    for(const auto& output:*job["completed"].getArray())if(output["state"].toString()=="done")
        if(hash(juce::File(output["path"].toString()))!=output["sha256"].toString())fail("A previously completed export is missing or changed: "+output["path"].toString());
}
void checkDestinations(const juce::var& job) {
    std::set<juce::String> completed;
    for(const auto& entry:*job["completed"].getArray())if(entry["state"].toString()=="done")completed.insert(entry["path"].toString());
    std::set<juce::String> seen;
    for(const auto& plan:*job["plans"].getArray()) {
        const double a=static_cast<double>(plan["startTime"]),b=static_cast<double>(plan["endTime"]);
        if(!std::isfinite(a)||!std::isfinite(b)||a<0||b<=a||b-a>3600)fail("Queued ranges must be finite and at most one hour each.");
        if(plan["source"].toString()!="master"&&!plan["source"].toString().startsWith("stem:")&&plan["source"].toString()!="selected_items"&&plan["source"].toString()!="selected_items_master")fail("Invalid queued source.");
        const auto* outputs=plan["outputs"].getArray();if(!outputs||outputs->isEmpty()||outputs->size()>2)fail("Invalid output plan.");
        for(const auto& out:*outputs) {
            const auto path=out["filePath"].toString();if(!juce::File::isAbsolutePath(path))fail("Choose an absolute local output directory.");
            const juce::File file(path);const auto format=out["format"].toString();
            if(!juce::StringArray{"wav","aiff","flac","mp3","ogg","raw"}.contains(format)||file.getFileExtension()!="."+format)fail("Invalid queued format.");
            if(!seen.insert(path.replaceCharacter('\\','/').toLowerCase()).second)fail("Queued outputs collide.");
            if(!file.getParentDirectory().isDirectory()||file.isSymbolicLink()||file.getParentDirectory().isSymbolicLink())fail("Output folder is missing or unsafe: "+path);
            if(!completed.count(path)&&file.exists())fail("Output already exists; no file was overwritten: "+path+". Rename/move that file or create a new job.");
            const int bits=static_cast<int>(out["bits"]),dither=static_cast<int>(out["ditherMode"]);
            if(dither<0||dither>4|| (format=="mp3"?(bits<32||bits>320):format=="ogg"?(bits<0||bits>10):!juce::StringArray{"16","18","20","22","24","32"}.contains(juce::String(bits))))fail("Unsupported queued bit depth/codec quality/dither.");
            RenderMetadata::Tags tags;juce::String error;if(!RenderMetadata::parse(out["metadata"],format,tags,error))fail(error);
        }
    }
}
void fingerprint(const juce::File& file, bool managed,const juce::File& dir,juce::Array<juce::var>& deps,std::set<juce::String>& seen) {
    if(!seen.insert(file.getFullPathName()).second)return;
    if(deps.size()>=12000)fail("Too many render dependencies.");
    auto dep=object();put(dep,"path",managed?file.getRelativePathFrom(dir):file.getFullPathName());put(dep,"managed",managed);put(dep,"sha256",hash(file));deps.add(dep);
}
void pluginDependencies(const juce::var& document,const juce::var& catalog,const juce::File& dir,juce::Array<juce::var>& deps,juce::Array<juce::var>& warnings,std::set<juce::String>& seen) {
    std::set<juce::String> plugins;
    const auto walk=[&](auto&& self,const juce::var& value,int depth)->void {
        if(depth>48)fail("Plugin state nesting is too deep.");
        if(const auto* array=value.getArray()){for(const auto& entry:*array)self(self,entry,depth+1);return;}
        const auto* obj=value.getDynamicObject();if(!obj)return;
        for(const auto& prop:obj->getProperties()) {
            const auto key=prop.name.toString();
            if(key=="unavailableFX"||key=="unavailableFXStages")if(prop.value.size()>0)fail("Resolve unavailable FX before adding this project to the queue.");
            if(key=="inputFXPaths"||key=="trackFXPaths"||key=="masterFXPaths") {if(const auto* paths=prop.value.getArray())for(const auto& path:*paths)if(path.toString().isNotEmpty())plugins.insert(path.toString());}
            else if(key=="instrumentPlugin"||key=="pluginPath") {if(prop.value.isString()&&prop.value.toString().isNotEmpty())plugins.insert(prop.value.toString());}
            else if(key!="undoHistory")self(self,prop.value,depth+1);
        }
    };walk(walk,document,0);
    const juce::StringArray builtins{"OpenStudio Piano","OpenStudio Drums","OpenStudio Basic Synth","OpenStudio Clean Guitar","OpenStudio EQ","OpenStudio Compressor","OpenStudio Gate","OpenStudio Limiter","OpenStudio Delay","OpenStudio Reverb","OpenStudio Chorus","OpenStudio Saturator","OpenStudio Preamp","OpenStudio Graphic EQ","OpenStudio Gain Phase","OpenStudio NAM Rack","OpenStudio FX Rack","OpenStudio Pitch Correct"};
    for(const auto& plugin:plugins) {
        if(builtins.contains(plugin)) {
            if(plugin=="OpenStudio FX Rack")warnings.add("FX Rack state may refer to external model/IR files that cannot be inventoried. Verify those resources before retrying.");
            continue;
        }
        juce::String path=plugin;
        if(const auto* entries=catalog.getArray())for(const auto& entry:*entries)if(entry["identifier"].toString()==plugin||entry["fileOrIdentifier"].toString()==plugin){path=entry["fileOrIdentifier"].toString();break;}
        if(!juce::File::isAbsolutePath(path))fail("Cannot fingerprint plugin identity: "+plugin+". This job requires a local identifiable plugin.");
        const juce::File file(path);
        if(file.isSymbolicLink())fail("Symlink plugin dependencies are outside this queue slice.");
        if(file.isDirectory()) {
            const auto members=bundleMembers(file);auto tree=object();juce::Array<juce::var> entries;
            for(const auto& member:members){entries.add(member);fingerprint(file.getChildFile(member),false,dir,deps,seen);}
            put(tree,"path",file.getFullPathName());put(tree,"managed",false);put(tree,"kind","bundle");put(tree,"members",entries);deps.add(tree);
        } else {if(file.getSize()>512*1024*1024)fail("Plugin binary exceeds the 512 MiB fingerprint limit.");fingerprint(file,false,dir,deps,seen);}
        warnings.add("External plugin "+plugin+": its binary is checked; opaque libraries, licences and nondeterministic behaviour require your review.");
    }
    if(const auto* assets=document["namAssets"].getArray())for(const auto& asset:*assets){
        const auto path=asset["path"].toString();if(!juce::File::isAbsolutePath(path))fail("Unresolved NAM/IR dependency.");
        fingerprint(juce::File(path),false,dir,deps,seen);warnings.add("NAM/IR asset remains external and must stay unchanged: "+path);
    }
}
}

DurableRenderQueue::DurableRenderQueue(const juce::File& directory):root(directory),ownerLock("OpenStudio-render-queue-"+juce::String::toHexString(directory.getFullPathName().hashCode64())){}
DurableRenderQueue::~DurableRenderQueue(){if(ownsLock)ownerLock.exit();}
juce::File DurableRenderQueue::defaultRoot(){
    const auto session=ProjectTabSession::storageFile();
    if(session.getFileName()=="project-tab-session.json")return session.getParentDirectory().getChildFile("render-queue");
    return session.getParentDirectory().getParentDirectory().getChildFile("RenderQueue");
}
juce::var DurableRenderQueue::run(const juce::String& action,const juce::var& request,AudioEngine& engine,const juce::var& catalog,const std::function<bool()>& alive) {
    juce::File creating;
    try {
        if(!ownsLock){ownsLock=ownerLock.enter(0);if(!ownsLock)fail("Another OpenStudio process owns this render queue.");}
        if(!root.createDirectory()||root.isSymbolicLink())fail("Render queue storage is unavailable.");
        if(!initialized) {
            // Our process owns the vault. Previously running jobs never resume automatically.
            for(const auto& dir:directories(root)) {
                auto job=read(dir);bool changed=false;
                changed=reconcilePublications(job);
                if(job["status"].toString()=="rendering"){put(job,"status","interrupted");put(job,"error","OpenStudio stopped during this job. Review and Retry; completed exports are retained.");changed=true;}
                if(changed)save(dir,job);cleanStagedOutputs(job);removeWork(dir);
            }
            // Never delete user destinations or committed jobs on discovery.
            for(const auto& dir:root.findChildFiles(juce::File::findDirectories,false))if(dir.getFileName().startsWith(".creating-")&&dir.isAChildOf(root)&&!dir.isSymbolicLink())dir.deleteRecursively();
            initialized=true;
        }
        if(action=="list") {
            juce::Array<juce::var> jobs;for(const auto& dir:directories(root))jobs.add(summary(read(dir)));
            auto result=object();put(result,"success",true);put(result,"jobs",jobs);return result;
        }
        if(action=="enqueue") {
            for(const auto& stale:root.findChildFiles(juce::File::findDirectories,false))if(stale.getFileName().startsWith(".removing-")){
                if(stale.isSymbolicLink()||!stale.isAChildOf(root)||!stale.deleteRecursively())fail("Removed queue files are still in use. Finish the current operation and reopen OpenStudio before adding more jobs.");
            }
            const auto dirs=directories(root);if(dirs.size()>=8)fail("Keep at most eight render jobs. Remove completed/cancelled jobs first.");
            const auto jobId=id(request["id"]),json=request["json"].toString();
            if(!hasBoundedJsonEnvelope(json,documentLimit))fail("Queued project JSON exceeds 16 MiB or is invalid.");
            const auto document=juce::JSON::parse(json);if(!document["tracks"].isArray())fail("Invalid captured project.");
            const auto final=root.getChildFile(jobId);if(final.exists())fail("Render job already exists.");
            creating=root.getChildFile(".creating-"+jobId);if(!creating.createDirectory()||creating.isSymbolicLink())fail("Cannot prepare render snapshot.");
            juce::int64 retainedBytes=0;for(const auto& dir:dirs)retainedBytes+=static_cast<juce::int64>(read(dir)["mediaBytes"]);
            const auto remaining=juce::jmin(mediaLimit,totalLimit-retainedBytes);if(remaining<0)fail("Render queue exceeds its 8 GiB retained media limit.");
            const auto source=request["sourceProject"].toString();
            const auto collected=ProjectMedia::collect(json,source.isEmpty()?juce::File():juce::File(source),creating,"Captured project",remaining,false);
            if(!static_cast<bool>(collected["success"]))fail(collected["error"].toString());
            const juce::File project(collected["projectPath"].toString());
            if(project.getSize()>static_cast<juce::int64>(documentLimit))fail("Collected project JSON exceeds 16 MiB.");
            const auto report=juce::JSON::parse(project.getSiblingFile("collection-report.json"));
            juce::Array<juce::var> deps,warnings;std::set<juce::String> seen;juce::int64 mediaBytes=0;
            for(const auto& item:*report["media"].getArray()) {
                const auto file=contained(project.getParentDirectory(),item["file"].toString());
                const auto digest=hash(file);if(digest!=hash(juce::File(item["source"].toString())))fail("Source changed during queue capture.");
                fingerprint(file,true,creating,deps,seen);mediaBytes+=file.getSize();
            }
            pluginDependencies(document,catalog,creating,deps,warnings,seen);
            const auto encoder=OpenStudioFFmpeg::findExecutable();
            bool requiresEncoder=false;
            if(const auto* plans=request["plans"].getArray())for(const auto& plan:*plans)if(const auto* outputs=plan["outputs"].getArray())for(const auto& out:*outputs)
                requiresEncoder|=out["format"].toString()=="mp3"||out["format"].toString()=="raw";
            if(requiresEncoder&&!encoder.existsAsFile())fail("This queued format requires the bundled FFmpeg encoder.");
            if(encoder.existsAsFile())fingerprint(encoder,false,creating,deps,seen);
            auto job=object();put(job,"version",1);put(job,"id",jobId);put(job,"durable",true);put(job,"status","pending");put(job,"createdAt",juce::Time::currentTimeMillis());
            put(job,"projectName",document["projectName"]);put(job,"project",project.getRelativePathFrom(creating));put(job,"projectSha256",hash(project));put(job,"appSha256",appHash());
            put(job,"mediaBytes",mediaBytes);put(job,"dependencies",deps);put(job,"warnings",warnings);put(job,"options",request["options"]);put(job,"plans",request["plans"]);put(job,"completed",juce::Array<juce::var>());
            if(!job["plans"].isArray()||job["plans"].size()<1||job["plans"].size()>64)fail("Queue supports at most 64 ranges / 128 output files per job.");
            const int rate=static_cast<int>(job["options"]["sampleRate"]);
            if(!juce::StringArray{"44100","48000","88200","96000","192000"}.contains(juce::String(rate))||!juce::StringArray{"mono","stereo"}.contains(job["options"]["channels"].toString()))fail("Unsupported queue sample rate/channel count.");
            checkDestinations(job);
            std::set<juce::String> destinations;for(const auto& plan:*job["plans"].getArray())for(const auto& out:*plan["outputs"].getArray())destinations.insert(out["filePath"].toString().toLowerCase());
            for(const auto& dir:dirs){const auto other=read(dir);for(const auto& plan:*other["plans"].getArray())for(const auto& out:*plan["outputs"].getArray())if(destinations.count(out["filePath"].toString().toLowerCase()))fail("An existing queued job already owns that output path. Choose another filename.");}
            save(creating,job);if(final.exists()||!creating.moveFileTo(final))fail("Could not publish render snapshot.");creating=juce::File();auto result=object();put(result,"success",true);put(result,"job",summary(job));return result;
        }
        const auto dir=root.getChildFile(id(request["id"]));auto job=read(dir);
        if(action=="remove") {
            if(job["status"].toString()=="rendering")fail("Cancel the running job before removing it.");
            const auto retired=root.getChildFile(".removing-"+dir.getFileName());
            if(!dir.isAChildOf(root)||dir.isSymbolicLink()||retired.exists()||!dir.moveFileTo(retired))fail("Could not retire retained queue files; the job was kept.");
            cleanStagedOutputs(job);retired.deleteRecursively();
        } else if(action=="retry") {
            if(!juce::StringArray{"error","interrupted","cancelled"}.contains(job["status"].toString()))fail("Only failed, interrupted or cancelled jobs can be retried.");
            reconcilePublications(job);validate(dir,job);checkDestinations(job);put(job,"status","pending");put(job,"error","");save(dir,job);
        } else if(action=="cancel") {
            if(job["status"].toString()=="done")fail("Completed jobs cannot be cancelled.");put(job,"status","cancelled");put(job,"error","Cancelled; completed files were kept.");save(dir,job);cleanStagedOutputs(job);removeWork(dir);
        } else if(action=="prepare") {
            if(job["status"].toString()!="pending")fail("This job is not pending; use Retry first.");
            cancelled=false;validate(dir,job);checkDestinations(job);
            put(job,"status","rendering");put(job,"error","");save(dir,job);
            const auto project=contained(dir,job["project"].toString());
            const auto json=ProjectMedia::resolveRelativePaths(project.loadFileAsString(),project);if(json.isEmpty())fail("Captured media paths could not be restored.");
            auto result=object();put(result,"success",true);put(result,"json",json);put(result,"job",summary(job));return result;
        } else if(action=="render") {
            if(job["status"].toString()!="rendering")fail("Job is not owned by a running queue transaction.");
            const auto keep=[&]{return !cancelled.load()&&alive();};const int index=static_cast<int>(request["index"]);
            const auto* plans=job["plans"].getArray();if(index<0||index>=plans->size())fail("Invalid queued range index.");
            const auto plan=(*plans)[index],options=job["options"];auto* completed=job["completed"].getArray();
            const auto done=[&](const juce::String& path){for(const auto& item:*completed)if(item["path"].toString()==path&&item["state"].toString()=="done")return true;return false;};
            bool needed=false;for(const auto& out:*plan["outputs"].getArray())needed|=!done(out["filePath"].toString());
            if(needed) {
                removeWork(dir);const auto work=dir.getChildFile("work");if(!work.createDirectory())fail("Cannot create queue render scratch directory.");
                const auto master=work.getChildFile("master.wav");juce::StringArray clips;
                if(const auto* ids=options["selectedClipIds"].getArray())for(const auto& clip:*ids)clips.add(clip.toString());
                if(plan["source"].toString().startsWith("selected_items")&&clips.isEmpty())fail("Selected-item snapshot has no selected audio clips.");
                if(!engine.renderProject(plan["source"].toString(),static_cast<double>(plan["startTime"]),static_cast<double>(plan["endTime"]),master.getFullPathName(),"wav",static_cast<double>(options["sampleRate"]),32,options["channels"].toString()=="mono"?1:2,static_cast<bool>(options["normalize"]),static_cast<bool>(options["addTail"]),static_cast<double>(options["tailLength"]),false,clips,keep,{},mediaLimit))fail(keep()?"Offline captured-project render failed.":"Render cancelled.");
                for(const auto& out:*plan["outputs"].getArray()) {
                    const auto path=out["filePath"].toString();if(done(path))continue;if(!keep())fail("Render cancelled.");
                    const juce::File target(path);if(target.exists())fail("Output already exists; it was kept: "+path);
                    const auto stageFile=target.getSiblingFile(".openstudio-render-"+job["id"].toString()+"-"+juce::Uuid().toString()+"."+out["format"].toString());
                    if(stageFile.exists())fail("Queue staging path unexpectedly exists.");
                    juce::TemporaryFile stage(target,stageFile);
                    auto intent=object();put(intent,"path",path);put(intent,"stage",stageFile.getFullPathName());put(intent,"state","encoding");
                    // Replace an unpublished attempt at this path, bounding retries.
                    for(int i=completed->size();--i>=0;)if((*completed)[i]["path"].toString()==path)completed->remove(i);
                    completed->add(intent);save(dir,job);
                    if(!engine.encodeRenderQueueMaster(master,stage.getFile(),out["format"].toString(),static_cast<int>(out["bits"]),static_cast<int>(out["ditherMode"]),out["metadata"],keep))fail(keep()?"Queued encoding failed; check available space and encoder.":"Render cancelled.");
                    put(completed->getReference(completed->size()-1),"sha256",hash(stage.getFile()));put(completed->getReference(completed->size()-1),"state","publishing");save(dir,job);
                    if(!keep())fail("Render cancelled before publication.");
                    // Hard-link publication is atomic and cannot replace an existing path.
                    // Both names are in the destination directory; unsupported filesystems fail closed.
                    std::error_code ec;std::filesystem::create_hard_link(std::filesystem::path(stage.getFile().getFullPathName().toWideCharPointer()),std::filesystem::path(target.getFullPathName().toWideCharPointer()),ec);
                    if(ec)fail("Could not publish export without overwriting; use a local filesystem supporting hard links: "+path);
                    put(completed->getReference(completed->size()-1),"state","done");save(dir,job);
                }
                removeWork(dir);
            }
        } else if(action=="finish") {
            for(const auto& plan:*job["plans"].getArray())for(const auto& out:*plan["outputs"].getArray()){
                bool done=false;for(const auto& item:*job["completed"].getArray())if(item["path"].toString()==out["filePath"].toString()&&item["state"].toString()=="done")done=true;
                if(!done)fail("Not every output completed; job was kept for Retry.");
            }
            put(job,"status","done");put(job,"error","");save(dir,job);cleanStagedOutputs(job);removeWork(dir);
        } else if(action=="fail") {
            reconcilePublications(job);
            put(job,"status",cancelled.load()?"cancelled":"error");put(job,"error",request["error"].toString().substring(0,4000));save(dir,job);cleanStagedOutputs(job);removeWork(dir);
        } else fail("Unknown render queue operation.");
        auto result=object();put(result,"success",true);put(result,"job",summary(job));return result;
    } catch(const juce::String& error) {
        if(creating!=juce::File()&&creating.isAChildOf(root)&&creating.getFileName().startsWith(".creating-")&&!creating.isSymbolicLink())creating.deleteRecursively();
        auto result=object();put(result,"success",false);put(result,"error",error);return result;
    } catch(const std::exception& error) {auto result=object();put(result,"success",false);put(result,"error",juce::String(error.what()));return result;}
}


void DurableRenderQueue::regression(const juce::File& output,AudioEngine& engine,const std::function<void(const juce::String&,bool,const juce::String&)>& check) {
    juce::ignoreUnused(output);
    const auto parent=juce::File::getSpecialLocation(juce::File::tempDirectory);
    const auto root=parent.getChildFile("os-render-"+juce::Uuid().toString());root.createDirectory();
    const auto source=root.getChildFile("fixture.wav"),vault=root.getChildFile("vault"),destination=root.getChildFile("mix.wav");
    juce::WavAudioFormat wav;std::unique_ptr<juce::OutputStream> stream=source.createOutputStream();
    auto writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(48000).withNumChannels(2).withBitsPerSample(32));
    juce::AudioBuffer<float> audio(2,4800);for(int c=0;c<2;++c)for(int i=0;i<4800;++i)audio.setSample(c,i,.1f*std::sin(i*.02f));
    if(!writer||!writer->writeFromAudioSampleBuffer(audio,0,4800)){check("durable_fixture",false,"Cannot write fixture");return;}writer.reset();
    const auto alive=[]{return true;};const auto jobId=juce::Uuid().toDashedString();
    auto request=object(),options=object(),plan=object(),out=object(),document=object(),track=object(),clip=object();
    put(clip,"id","clip");put(clip,"filePath",source.getFullPathName());put(clip,"duration",.1);put(track,"id","track");put(track,"clips",juce::Array<juce::var>{clip});
    put(document,"tracks",juce::Array<juce::var>{track});put(document,"projectName","Captured");
    put(options,"sampleRate",48000);put(options,"channels","stereo");put(options,"format","wav");put(options,"fileName","mix");
    put(out,"filePath",destination.getFullPathName());put(out,"format","wav");put(out,"bits",24);put(out,"ditherMode",0);put(out,"metadata",object());
    put(plan,"source","master");put(plan,"startTime",0.0);put(plan,"endTime",.1);put(plan,"outputs",juce::Array<juce::var>{out});
    put(request,"id",jobId);put(request,"json",juce::JSON::toString(document));put(request,"options",options);put(request,"plans",juce::Array<juce::var>{plan});
    juce::File project,copied;
    {
        DurableRenderQueue queue(vault);auto enqueue=queue.run("enqueue",request,engine,{},alive);
        check("durable_enqueue_media_snapshot",static_cast<bool>(enqueue["success"]),"Checked collection and immutable snapshot publication.");
        if(!static_cast<bool>(enqueue["success"])) {check("durable_enqueue_detail",false,enqueue["error"].toString());return;}
        auto job=read(vault.getChildFile(jobId));project=contained(vault.getChildFile(jobId),job["project"].toString());copied=contained(vault.getChildFile(jobId),job["dependencies"][0]["path"].toString());
        check("durable_media_copied_and_hashed",copied!=source&&hash(copied)==hash(source),"Known media bytes and identities belong to this job.");
        source.deleteFile();destination.replaceWithText("existing-user-file");const auto previous=hash(destination);
        check("durable_existing_destination_preserved",!static_cast<bool>(queue.run("prepare",request,engine,{},alive)["success"])&&hash(destination)==previous,"Destination collision fails before graph use.");destination.deleteFile();
        juce::MemoryBlock original;copied.loadFileAsData(original);copied.replaceWithText("changed");
        check("durable_changed_media_rejected",!static_cast<bool>(queue.run("prepare",request,engine,{},alive)["success"]),"Captured-media checksum changes block use.");copied.replaceWithData(original.getData(),original.getSize());
        const auto prepared=queue.run("prepare",request,engine,{},alive);
        check("durable_deleted_original_does_not_break_snapshot",static_cast<bool>(prepared["success"])&&prepared["json"].toString().contains(copied.getFullPathName().replace("\\","\\\\")),"Only collected paths are used after the original is removed.");
        check("durable_finish_requires_all_outputs",!static_cast<bool>(queue.run("finish",request,engine,{},alive)["success"]),"Incomplete work cannot become completed.");
        queue.cancel();auto render=request.clone();put(render,"index",0);
        check("durable_cancel_stops_native_render",!static_cast<bool>(queue.run("render",render,engine,{},alive)["success"])&&!destination.exists(),"Cooperative cancellation reaches the renderer before publication.");
        auto reason=request.clone();put(reason,"error","Cancelled render");queue.run("fail",reason,engine,{},alive);
        queue.run("retry",request,engine,{},alive);copied.replaceWithText("changed after cancellation");
        queue.run("prepare",request,engine,{},alive);put(reason,"error","Dependency changed");const auto failed=queue.run("fail",reason,engine,{},alive);
        check("durable_previous_cancel_does_not_mask_dependency_failure",failed["job"]["status"].toString()=="error","Each preparation retires the previous job's cancellation flag before validation.");
        copied.replaceWithData(original.getData(),original.getSize());queue.run("retry",request,engine,{},alive);queue.run("prepare",request,engine,{},alive);
        // Leave a realistic interrupted publication intent for the next owner.
        job=read(vault.getChildFile(jobId));destination.replaceWithText("published-before-crash");auto intent=object();put(intent,"path",destination.getFullPathName());put(intent,"sha256",hash(destination));put(intent,"state","publishing");put(job,"completed",juce::Array<juce::var>{intent});save(vault.getChildFile(jobId),job);
    }
    {
        DurableRenderQueue restarted(vault);const auto listed=restarted.run("list",{},engine,{},alive);
        check("durable_restart_requires_explicit_retry",listed["jobs"][0]["status"].toString()=="interrupted","A fresh owner discovers work without executing it.");
        check("durable_restart_adopts_published_output",listed["jobs"][0]["completedFiles"].size()==1,"Intent SHA reconciles a completed export after crash.");
        const auto retried=restarted.run("retry",request,engine,{},alive);
        check("durable_retry_preserves_completed_output",static_cast<bool>(retried["success"])&&retried["job"]["completedFiles"].size()==1,"Retry validates and retains already published files.");
        destination.replaceWithText("user-edited");
        check("durable_changed_completed_output_rejected",!static_cast<bool>(restarted.run("prepare",request,engine,{},alive)["success"]),"Completed-file identities cannot be silently replaced.");
        const auto removed=restarted.run("remove",request,engine,{},alive);
        check("durable_remove_keeps_user_export",static_cast<bool>(removed["success"])&&destination.loadFileAsString()=="user-edited","Only owned vault media/snapshots are deleted.");
        const auto plugin=root.getChildFile("fixture.clap");plugin.replaceWithText("binary identity fixture");
        auto pluginRequest=request.clone(),pluginDocument=document.clone(),pluginTrack=track.clone();
        put(pluginTrack,"clips",juce::Array<juce::var>());put(pluginTrack,"trackFXPaths",juce::Array<juce::var>{plugin.getFullPathName()});
        put(pluginDocument,"tracks",juce::Array<juce::var>{pluginTrack});put(pluginRequest,"id",juce::Uuid().toDashedString());put(pluginRequest,"json",juce::JSON::toString(pluginDocument));
        auto pluginOut=out.clone();put(pluginOut,"filePath",root.getChildFile("plugin.wav").getFullPathName());auto pluginPlan=plan.clone();put(pluginPlan,"outputs",juce::Array<juce::var>{pluginOut});put(pluginRequest,"plans",juce::Array<juce::var>{pluginPlan});
        const auto pluginSaved=restarted.run("enqueue",pluginRequest,engine,{},alive);check("durable_external_plugin_identity_captured",static_cast<bool>(pluginSaved["success"])&&pluginSaved["job"]["warnings"].size()>0,"Known binaries are fingerprinted and opaque dependencies reported.");
        plugin.deleteFile();check("durable_missing_plugin_rejected",!static_cast<bool>(restarted.run("prepare",pluginRequest,engine,{},alive)["success"]),"Missing captured plugin binary blocks graph loading.");
        plugin.replaceWithText("updated binary fixture");check("durable_changed_plugin_rejected",!static_cast<bool>(restarted.run("prepare",pluginRequest,engine,{},alive)["success"]),"Changed binary cannot silently substitute for its capture.");
        restarted.run("remove",pluginRequest,engine,{},alive);
        auto unsafe=request.clone();put(unsafe,"id","../../escape");check("durable_owner_traversal_rejected",!static_cast<bool>(restarted.run("enqueue",unsafe,engine,{},alive)["success"]),"Owner identities cannot escape the vault.");
        const auto blocked=root.getChildFile("blocked");blocked.createDirectory();blocked.getChildFile("job.json").createDirectory();
        bool rejected=false;try{auto minimal=object();save(blocked,minimal);}catch(const juce::String&){rejected=true;}
        check("durable_checkpoint_write_failure_rejected",rejected&&blocked.getChildFile("job.json").isDirectory(),"Checked document writes do not claim success on an unwritable destination.");
    }
    // Each encoder consumes exactly this same completed float master.
    const auto master=root.getChildFile("encoder-master.wav");std::unique_ptr<juce::OutputStream> masterStream=master.createOutputStream();
    auto mw=wav.createWriterFor(masterStream,juce::AudioFormatWriterOptions().withSampleRate(48000).withNumChannels(2).withBitsPerSample(32));if(mw)mw->writeFromAudioSampleBuffer(audio,0,4800);mw.reset();
    for(const auto* format:{"wav","aiff","flac","ogg","mp3","raw"}) {
        const int bits=juce::String(format)=="mp3"?192:juce::String(format)=="ogg"?4:22;
        const auto encoded=root.getChildFile(juce::String("encoded.")+format);
        const bool pass=engine.encodeRenderQueueMaster(master,encoded,format,bits,1,{},alive);
        juce::AudioFormatManager fm;fm.registerBasicFormats();std::unique_ptr<juce::AudioFormatReader> reader(fm.createReaderFor(encoded));
        const bool nativeReadable=juce::String(format)=="mp3"||juce::String(format)=="raw"||reader&&reader->lengthInSamples==4800&&reader->numChannels==2;
        check("durable_shared_master_encode_"+juce::String(format),pass&&encoded.getSize()>0&&nativeReadable,"File/length invariants only; subjective quality not asserted.");
    }
    if(root.isAChildOf(parent)&&root.getFileName().startsWith("os-render-")&&!root.isSymbolicLink())root.deleteRecursively();
}
