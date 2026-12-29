#include "DurableRenderQueue.h"
#include "AudioEngine.h"
#include "ProjectFileStore.h"
#include "ProjectMedia.h"
#include "ProjectTabSession.h"
#include "RenderMetadata.h"
#include "JsonEnvelope.h"
#include "FFmpegLocator.h"
#include <algorithm>
#include <filesystem>
#include <set>
#include <map>
#if JUCE_MAC || JUCE_LINUX
 #include <unistd.h>
#endif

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
// A WAV master may still require FFmpeg for final sample-rate conversion.
// Only the system executable may be reached through package-manager links.
// Keep strict no-link checks on captured media, plugins, bundles and outputs.
juce::File executableFile(const juce::File& file) {
    if (!file.existsAsFile() || file.isSymbolicLink())
        fail("Missing or unsafe FFmpeg dependency: " + file.getFullPathName());
   #if JUCE_MAC || JUCE_LINUX
    std::error_code error;
    const auto path = file.getFullPathName().toStdString();
    if (!std::filesystem::is_regular_file(path, error) || ::access(path.c_str(), X_OK) != 0)
        fail("Missing or non-executable FFmpeg dependency: " + file.getFullPathName());
   #endif
    return file;
}
juce::File encoderTarget(const juce::File& candidate) {
    if (candidate == juce::File()) return {};
   #if JUCE_MAC || JUCE_LINUX
    if (!OpenStudioFFmpeg::bundledCandidates().contains(candidate)) {
        std::error_code error;
        const auto target = std::filesystem::canonical(candidate.getFullPathName().toStdString(), error);
        if (error) fail("Missing system FFmpeg: " + candidate.getFullPathName());
        return executableFile(juce::File(juce::String::fromUTF8(target.c_str())));
    }
   #endif
    return executableFile(candidate);
}
juce::File checkedEncoder(const juce::var& job, const juce::File& candidate) {
    const auto captured = job["encoderPath"].toString();
    if (captured.isEmpty()) {
        if (job["encoderSha256"].toString().isNotEmpty())
            fail("The queued FFmpeg path is missing. Recapture the job.");
        return {};
    }
    const auto current = encoderTarget(candidate);
    if (current.getFullPathName() != captured || hash(current) != job["encoderSha256"].toString())
        fail("The queued FFmpeg encoder has changed. Restore it or create a new job.");
    return current;
}
thread_local const juce::var* activeEncoderJob = nullptr;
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
    // Discovery and cleanup run before prepare. Check nested data here so a
    // broken checkpoint never drives a filesystem operation or array dereference.
    std::set<juce::String> destinations;
    for (const auto& plan : *plans) {
        const auto* outputs = plan["outputs"].getArray();
        if (!outputs || outputs->isEmpty() || outputs->size() > 2) fail("Invalid retained output plan.");
        for (const auto& out : *outputs) {
            const auto path = out["filePath"].toString();
            if (!juce::File::isAbsolutePath(path) || !destinations.insert(path).second)
                fail("Invalid retained output path.");
        }
    }
    for (const auto& entry : *job["completed"].getArray()) {
        if (!destinations.erase(entry["path"].toString())
            || !juce::StringArray{"encoding","publishing","unpublished","done"}.contains(entry["state"].toString()))
            fail("Invalid retained output checkpoint.");
    }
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
// AudioEngine::renderProject uses the common active source clock for its
// intermediate WAV. Only an encoder-free job needs this extra preflight.
void validateWithoutEncoder(const juce::var& job, const juce::File& project) {
    const auto document = juce::JSON::parse(ProjectMedia::resolveRelativePaths(project.loadFileAsString(), project));
    const auto* tracks = document["tracks"].getArray();
    if (!tracks) fail("Could not inspect queued source sample rates.");
    const auto& options = job["options"];
    const double requested = static_cast<double>(options["sampleRate"]);
    const bool anySolo = std::any_of(tracks->begin(), tracks->end(),
                                     [](const auto& track) { return static_cast<bool>(track["soloed"]); });
    std::set<juce::String> selected;
    if (const auto* ids = options["selectedClipIds"].getArray())
        for (const auto& clip : *ids) selected.insert(clip.toString());
    juce::AudioFormatManager formats;
    formats.registerBasicFormats();
    std::map<juce::String, double> rates;
    for (const auto& plan : *job["plans"].getArray()) {
        if (const auto* outputs = plan["outputs"].getArray())
            for (const auto& out : *outputs)
                if (out["format"].toString() == "mp3" || out["format"].toString() == "raw")
                    fail("This queued format requires FFmpeg. Install FFmpeg and recapture the job.");
        const auto source = plan["source"].toString();
        const bool stem = source.startsWith("stem:");
        double commonRate = 0.0;
        bool mixed = false;
        for (const auto& track : *tracks) {
            if (stem ? track["id"].toString() != source.substring(5)
                     : static_cast<bool>(track["muted"]) || (anySolo && !static_cast<bool>(track["soloed"])
                                                                     && !static_cast<bool>(track["soloSafe"])))
                continue;
            const auto* clips = track["clips"].getArray();
            if (!clips) continue;
            for (const auto& clip : *clips) {
                // Selected items via master use the entire session's rate reference.
                if (static_cast<bool>(clip["muted"]) || (source == "selected_items" && !selected.count(clip["id"].toString())))
                    continue;
                const auto path = clip["filePath"].toString();
                if (path.isEmpty()) continue;
                auto [entry, inserted] = rates.emplace(path, 0.0);
                if (inserted) {
                    std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(juce::File(path)));
                    if (reader) entry->second = reader->sampleRate;
                }
                const auto rate = entry->second;
                if (rate <= 0.0) continue;
                if (commonRate == 0.0) commonRate = rate;
                else if (std::abs(commonRate - rate) > 1.0) { mixed = true; break; }
            }
            if (mixed) break;
        }
        if (!mixed && commonRate > 0 && commonRate <= 192000 && std::abs(commonRate - requested) > 1.0)
            fail("Queued sample-rate conversion requires FFmpeg. Install FFmpeg and recapture the job, or use the source rate.");
    }
}
void validate(const juce::File& dir,const juce::var& job) {
    if(job["appSha256"].toString()!=appHash())fail("OpenStudio changed since this job was captured. Keep its outputs and create a new job with this build.");
    const auto encoder = checkedEncoder(job, OpenStudioFFmpeg::findExecutable());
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
    if (encoder == juce::File()) validateWithoutEncoder(job, project);
    for(const auto& output:*job["completed"].getArray())if(output["state"].toString()=="done")
        if(hash(juce::File(output["path"].toString()))!=output["sha256"].toString())fail("A previously completed export is missing or changed: "+output["path"].toString());
}
std::filesystem::path queuePath(const juce::File& file) {
    return std::filesystem::u8path(file.getFullPathName().toRawUTF8());
}
juce::String resolvedDirectory(const juce::File& directory, bool required = true) {
    std::error_code error;
    const auto path = std::filesystem::canonical(queuePath(directory), error);
    if (error) {
        if (required) fail("Cannot resolve the queued folder: " + directory.getFullPathName());
        // An offline destination in a retained job must not block unrelated jobs.
        return directory.getFullPathName().replaceCharacter('\\', '/');
    }
   #if JUCE_WINDOWS
    return juce::String(path.c_str()).replaceCharacter('\\', '/');
   #else
    return juce::String::fromUTF8(path.c_str());
   #endif
}
juce::String checkedOutputDirectory(const juce::var& out, const juce::File& vault) {
    const juce::File file(out["filePath"].toString());
    const auto parent = file.getParentDirectory();
    if (!parent.isDirectory() || file.isSymbolicLink() || parent.isSymbolicLink())
        fail("Output folder is missing or unsafe: " + file.getFullPathName());
    const auto directory = resolvedDirectory(parent);
    const auto storage = resolvedDirectory(vault);
    // Queue cleanup can recursively remove any job inside this tree. A
    // symlink higher in the path is just as dangerous as a direct child.
    if (directory.equalsIgnoreCase(storage) || directory.startsWithIgnoreCase(storage + "/"))
        fail("Choose an export folder outside render queue storage.");
    if (out.hasProperty("capturedDirectory") && out["capturedDirectory"].toString() != directory)
        fail("The queued output folder changed. Restore it or create a new job.");
    return directory;
}
void cleanStagedOutputs(const juce::var& job) {
    // An interrupted job can be discovered after a folder link has been
    // redirected. A matching job prefix alone cannot establish ownership.
    const auto prefix = ".openstudio-render-" + job["id"].toString() + "-";
    for (const auto& entry : *job["completed"].getArray()) {
        const auto path = entry["stage"].toString();
        if (!juce::File::isAbsolutePath(path)) continue;
        const juce::File stage(path), target(entry["path"].toString());
        const auto token = stage.getFileNameWithoutExtension().substring(prefix.length());
        if (!stage.getFileName().startsWith(prefix) || token.length() != 32
            || !token.containsOnly("0123456789abcdef") || stage.getFileExtension() != target.getFileExtension()
            || !stage.existsAsFile() || stage.isSymbolicLink()) continue;
        for (const auto& plan : *job["plans"].getArray()) for (const auto& out : *plan["outputs"].getArray()) {
            if (out["filePath"] != entry["path"]) continue;
            const auto captured = out["capturedDirectory"].toString();
            if (captured.isNotEmpty() && !target.getFileName().startsWithIgnoreCase(".openstudio-render-")
                && resolvedDirectory(stage.getParentDirectory(), false) == captured)
                stage.deleteFile();
        }
    }
}
std::set<juce::String> checkDestinations(const juce::var& job, const juce::File& vault, bool capture = false) {
    std::set<juce::String> completed;
    for(const auto& entry:*job["completed"].getArray())if(entry["state"].toString()=="done")completed.insert(entry["path"].toString());
    std::set<juce::String> seen;
    for(const auto& plan:*job["plans"].getArray()) {
        const double a=static_cast<double>(plan["startTime"]),b=static_cast<double>(plan["endTime"]);
        if(!std::isfinite(a)||!std::isfinite(b)||a<0||b<=a||b-a>3600)fail("Queued ranges must be finite and at most one hour each.");
        if(plan["source"].toString()!="master"&&!plan["source"].toString().startsWith("stem:")&&plan["source"].toString()!="selected_items"&&plan["source"].toString()!="selected_items_master")fail("Invalid queued source.");
        auto* outputs=plan["outputs"].getArray();if(!outputs||outputs->isEmpty()||outputs->size()>2)fail("Invalid output plan.");
        for(auto& out:*outputs) {
            const auto path=out["filePath"].toString();if(!juce::File::isAbsolutePath(path))fail("Choose an absolute local output directory.");
            const juce::File file(path);const auto format=out["format"].toString();
            if (file.getFileName().startsWithIgnoreCase(".openstudio-render-"))
                fail("Choose a filename outside the reserved queue staging names.");
            if(!juce::StringArray{"wav","aiff","flac","mp3","ogg","raw"}.contains(format)||file.getFileExtension()!="."+format)fail("Invalid queued format.");
            const auto directory = checkedOutputDirectory(out, vault);
            if (!seen.insert((directory + "/" + file.getFileName()).toLowerCase()).second) fail("Queued outputs collide.");
            if (capture) put(out, "capturedDirectory", directory);
            if(!completed.count(path)&&file.exists())fail("Output already exists; no file was overwritten: "+path+". Rename/move that file or create a new job.");
            const int bits=static_cast<int>(out["bits"]),dither=static_cast<int>(out["ditherMode"]);
            if(dither<0||dither>4|| (format=="mp3"?(bits<32||bits>320):format=="ogg"?(bits<0||bits>10):!juce::StringArray{"16","18","20","22","24","32"}.contains(juce::String(bits))))fail("Unsupported queued bit depth/codec quality/dither.");
            RenderMetadata::Tags tags;juce::String error;if(!RenderMetadata::parse(out["metadata"],format,tags,error))fail(error);
        }
    }
    return seen;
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
            if ((key == "unavailableFX" && prop.value.size() > 0)
                || (key == "unavailableFXStages" && (prop.value.size() > 0 || prop.value["master"].size() > 0
                                                                              || prop.value["monitor"].size() > 0)))
                fail("Resolve unavailable FX before adding this project to the queue.");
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
juce::File DurableRenderQueue::encoderForConversion() {
    const auto candidate = OpenStudioFFmpeg::findExecutable();
    if (activeEncoderJob == nullptr) return candidate;
    // Recheck at use after a potentially long render. Never run a path supplied
    // solely by the snapshot, or a new PATH executable selected after capture.
    try { return checkedEncoder(*activeEncoderJob, candidate); }
    catch (const juce::String&) { return {}; }
}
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
            const auto encoder=encoderTarget(OpenStudioFFmpeg::findExecutable());
            auto job=object();put(job,"version",1);put(job,"id",jobId);put(job,"durable",true);put(job,"status","pending");put(job,"createdAt",juce::Time::currentTimeMillis());
            if (encoder.existsAsFile()) {
                put(job, "encoderPath", encoder.getFullPathName());
                put(job, "encoderSha256", hash(encoder));
            }
            put(job,"projectName",document["projectName"]);put(job,"project",project.getRelativePathFrom(creating));put(job,"projectSha256",hash(project));put(job,"appSha256",appHash());
            put(job,"mediaBytes",mediaBytes);put(job,"dependencies",deps);put(job,"warnings",warnings);put(job,"options",request["options"]);put(job,"plans",request["plans"].clone());put(job,"completed",juce::Array<juce::var>());
            if(!job["plans"].isArray()||job["plans"].size()<1||job["plans"].size()>64)fail("Queue supports at most 64 ranges / 128 output files per job.");
            const int rate=static_cast<int>(job["options"]["sampleRate"]);
            if(!juce::StringArray{"44100","48000","88200","96000","192000"}.contains(juce::String(rate))||!juce::StringArray{"mono","stereo"}.contains(job["options"]["channels"].toString()))fail("Unsupported queue sample rate/channel count.");
            const auto destinations = checkDestinations(job, root, true);
            if (encoder == juce::File()) validateWithoutEncoder(job, project);
            for (const auto& dir : dirs) {
                const auto other = read(dir);
                for (const auto& plan : *other["plans"].getArray()) for (const auto& out : *plan["outputs"].getArray()) {
                    const juce::File file(out["filePath"].toString());
                    const auto directory = out.hasProperty("capturedDirectory") ? out["capturedDirectory"].toString()
                        : resolvedDirectory(file.getParentDirectory(), false);
                    if (destinations.count((directory + "/" + file.getFileName()).toLowerCase()))
                        fail("An existing queued job already owns that output path. Choose another filename.");
                }
            }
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
            reconcilePublications(job);validate(dir,job);checkDestinations(job,root);put(job,"status","pending");put(job,"error","");save(dir,job);
        } else if(action=="cancel") {
            if(job["status"].toString()=="done")fail("Completed jobs cannot be cancelled.");put(job,"status","cancelled");put(job,"error","Cancelled; completed files were kept.");save(dir,job);cleanStagedOutputs(job);removeWork(dir);
        } else if(action=="prepare") {
            if(job["status"].toString()!="pending")fail("This job is not pending; use Retry first.");
            cancelled=false;validate(dir,job);checkDestinations(job,root);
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
                const juce::ScopedValueSetter<const juce::var*> bindEncoder(activeEncoderJob, &job);
                removeWork(dir);const auto work=dir.getChildFile("work");if(!work.createDirectory())fail("Cannot create queue render scratch directory.");
                const auto master=work.getChildFile("master.wav");juce::StringArray clips;
                if(const auto* ids=options["selectedClipIds"].getArray())for(const auto& clip:*ids)clips.add(clip.toString());
                if(plan["source"].toString().startsWith("selected_items")&&clips.isEmpty())fail("Selected-item snapshot has no selected audio clips.");
                if(!engine.renderProject(plan["source"].toString(),static_cast<double>(plan["startTime"]),static_cast<double>(plan["endTime"]),master.getFullPathName(),"wav",static_cast<double>(options["sampleRate"]),32,options["channels"].toString()=="mono"?1:2,static_cast<bool>(options["normalize"]),static_cast<bool>(options["addTail"]),static_cast<double>(options["tailLength"]),false,clips,keep,{},mediaLimit))fail(keep()?"Offline captured-project render failed.":"Render cancelled.");
                for(const auto& out:*plan["outputs"].getArray()) {
                    const auto path=out["filePath"].toString();if(done(path))continue;if(!keep())fail("Render cancelled.");
                    const auto physical = checkedOutputDirectory(out, root);
                    const auto target = juce::File(physical).getChildFile(juce::File(path).getFileName());
                    if(target.exists())fail("Output already exists; it was kept: "+path);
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
                    checkedOutputDirectory(out, root);
                    std::error_code ec;std::filesystem::create_hard_link(queuePath(stage.getFile()),queuePath(target),ec);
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
   #if JUCE_MAC || JUCE_LINUX
    {
        const auto binary = root.getChildFile("encoder-a");
        const auto alternate = root.getChildFile("encoder-b");
        const auto link = root.getChildFile("ffmpeg");
        bool accepted = false, retargetRejected = false, changedRejected = false, mediaRejected = false;
        if (binary.replaceWithText("encoder fixture") && binary.setExecutePermission(true)
            && binary.copyFileTo(alternate) && alternate.setExecutePermission(true)
            && juce::File::createSymbolicLink(link, binary.getFileName(), false)) {
            auto captured = object();
            try {
                const auto target = encoderTarget(link);
                put(captured, "encoderPath", target.getFullPathName());
                put(captured, "encoderSha256", hash(target));
                accepted = checkedEncoder(captured, link) == encoderTarget(binary) && !target.isSymbolicLink();
            } catch (const juce::String&) {}
            try { hash(link); } catch (const juce::String&) { mediaRejected = true; }
            if (juce::File::createSymbolicLink(link, alternate.getFileName(), true)) {
                try { checkedEncoder(captured, link); } catch (const juce::String&) { retargetRejected = true; }
            }
            if (binary.replaceWithText("changed encoder") && binary.setExecutePermission(true)) {
                try { checkedEncoder(captured, binary); } catch (const juce::String&) { changedRejected = true; }
            }
        }
        bool nonExecutableRejected = false;
        if (binary.setExecutePermission(false)) {
            try { executableFile(binary); } catch (const juce::String&) { nonExecutableRejected = true; }
        }
        check("durable_encoder_execute_permission", nonExecutableRejected,
              "Bundled and resolved system dependencies require execute permission.");
        check("durable_system_encoder_link", accepted && mediaRejected,
              "A system FFmpeg link resolves to a regular executable. Media fingerprints still reject links.");
        check("durable_system_encoder_identity", retargetRejected && changedRejected,
              "Changing the encoder target or its bytes invalidates a captured job.");
    }
   #endif
    const auto source=root.getChildFile("fixture.wav"),vault=root.getChildFile("vault"),destination=root.getChildFile("mix.wav");
    juce::WavAudioFormat wav;std::unique_ptr<juce::OutputStream> stream=source.createOutputStream();
    auto writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(48000).withNumChannels(2).withBitsPerSample(32));
    juce::AudioBuffer<float> audio(2,4800);for(int c=0;c<2;++c)for(int i=0;i<4800;++i)audio.setSample(c,i,.1f*std::sin(i*.02f));
    if(!writer||!writer->writeFromAudioSampleBuffer(audio,0,4800)){check("durable_fixture",false,"Cannot write fixture");return;}writer.reset();
    const auto alive=[]{return true;};const auto jobId=juce::Uuid().toDashedString();
    auto request=object(),options=object(),plan=object(),out=object(),document=object(),track=object(),clip=object();
    put(clip,"id","clip");put(clip,"filePath",source.getFullPathName());put(clip,"duration",.1);put(track,"id","track");put(track,"clips",juce::Array<juce::var>{clip});
    put(document,"tracks",juce::Array<juce::var>{track});put(document,"projectName","Captured");put(document,"unavailableFXStages",object());
    put(options,"sampleRate",48000);put(options,"channels","stereo");put(options,"format","wav");put(options,"fileName","mix");
    put(out,"filePath",destination.getFullPathName());put(out,"format","wav");put(out,"bits",24);put(out,"ditherMode",0);put(out,"metadata",object());
    put(plan,"source","master");put(plan,"startTime",0.0);put(plan,"endTime",.1);put(plan,"outputs",juce::Array<juce::var>{out});
    put(request,"id",jobId);put(request,"json",juce::JSON::toString(document));put(request,"options",options);put(request,"plans",juce::Array<juce::var>{plan});
    juce::File project,copied;
    {
        DurableRenderQueue queue(vault);
        for (const auto* stage : {"master", "monitor"}) {
            auto pending = document.clone(), stages = object(), slot = object(), blockedRequest = request.clone();
            put(slot, "pluginPath", "OpenStudio EQ");
            put(stages, stage, juce::Array<juce::var>{slot});
            put(pending, "unavailableFXStages", stages);
            put(blockedRequest, "json", juce::JSON::toString(pending));
            const auto blocked = queue.run("enqueue", blockedRequest, engine, {}, alive);
            check("durable_unavailable_fx_" + juce::String(stage),
                  !static_cast<bool>(blocked["success"]) && blocked["error"].toString().contains("unavailable FX"),
                  "Retained unavailable stages block capture even for a built-in plugin.");
        }
        auto enqueue=queue.run("enqueue",request,engine,{},alive);
        check("durable_enqueue_media_snapshot",static_cast<bool>(enqueue["success"]),"Checked collection and immutable snapshot publication.");
        if(!static_cast<bool>(enqueue["success"])) {check("durable_enqueue_detail",false,enqueue["error"].toString());return;}
        auto job=read(vault.getChildFile(jobId));project=contained(vault.getChildFile(jobId),job["project"].toString());copied=contained(vault.getChildFile(jobId),job["dependencies"][0]["path"].toString());
        check("durable_media_copied_and_hashed",copied!=source&&hash(copied)==hash(source),"Known media bytes and identities belong to this job.");
        {
            const auto requestAt = [&](const juce::File& file) {
                auto candidate = request.clone(), range = plan.clone(), target = out.clone();
                put(candidate, "id", juce::Uuid().toDashedString());
                put(target, "filePath", file.getFullPathName());
                put(range, "outputs", juce::Array<juce::var>{target});
                put(candidate, "plans", juce::Array<juce::var>{range});
                return candidate;
            };
            const auto collision = queue.run("enqueue", requestAt(root.getChildFile("MIX.wav")), engine, {}, alive);
            check("durable_case_variant_collision", !static_cast<bool>(collision["success"])
                && collision["error"].toString().contains("already owns"),
                "Case variants cannot reserve the same destination across jobs.");
            const auto stagedName = ".openstudio-render-" + jobId + "-" + juce::Uuid().toString() + ".wav";
            const auto staged = root.getChildFile(stagedName);
            const auto reserved = queue.run("enqueue", requestAt(staged), engine, {}, alive);
            auto interrupted = job.clone(), intent = object();
            put(intent, "path", out["filePath"]);
            put(intent, "stage", staged.getFullPathName());
            put(intent, "state", "encoding");
            put(interrupted, "completed", juce::Array<juce::var>{intent});
            const auto unrelated = staged.getSiblingFile(".openstudio-render-" + jobId + "-notes.wav");
            const bool written = staged.replaceWithText("partial") && unrelated.replaceWithText("kept");
            cleanStagedOutputs(interrupted);
            put(intent, "stage", unrelated.getFullPathName());
            cleanStagedOutputs(interrupted);
            check("durable_cleanup_requires_owned_staging_name", written && !static_cast<bool>(reserved["success"])
                && !staged.exists() && unrelated.loadFileAsString() == "kept",
                "Only an exact staging name can be cleaned, and it cannot be reserved as an export.");
            const auto inVault = vault.getChildFile(jobId).getChildFile("unsafe.wav");
            const auto denied = queue.run("enqueue", requestAt(inVault), engine, {}, alive);
            check("durable_rejects_vault_destination", !static_cast<bool>(denied["success"])
                && denied["error"].toString().contains("queue storage") && !inVault.exists(),
                "Clearing a different job must never delete a published export.");
           #if JUCE_MAC || JUCE_LINUX
            const auto link = root.getChildFile("exports-link");
            const auto throughLink = requestAt(link.getChildFile(jobId).getChildFile("unsafe.wav"));
            const bool linked = vault.createSymbolicLink(link, false);
            const auto indirect = queue.run("enqueue", throughLink, engine, {}, alive);
            check("durable_rejects_aliased_vault_destination", linked && !static_cast<bool>(indirect["success"])
                && indirect["error"].toString().contains("queue storage"),
                "An ancestor symlink cannot redirect a queued export into the cleanup tree.");
            const auto first = root.getChildFile("first"), second = root.getChildFile("second");
            const auto relative = juce::String("nested/mix.wav");
            const bool preparedDirs = first.getChildFile("nested").createDirectory()
                && second.getChildFile("nested").createDirectory() && first.createSymbolicLink(link, true);
            const auto linkedRequest = requestAt(link.getChildFile(relative));
            const auto captured = queue.run("enqueue", linkedRequest, engine, {}, alive);
            const auto duplicate = queue.run("enqueue", requestAt(first.getChildFile(relative)), engine, {}, alive);
            check("durable_rejects_aliased_output_collision", preparedDirs && static_cast<bool>(captured["success"])
                && !static_cast<bool>(duplicate["success"]) && duplicate["error"].toString().contains("already owns"),
                "Two paths to the same output folder reserve only one file.");
            const bool changed = second.createSymbolicLink(link, true);
            const auto moved = queue.run("prepare", linkedRequest, engine, {}, alive);
            check("durable_rejects_redirected_output_folder", changed && !static_cast<bool>(moved["success"])
                && moved["error"].toString().contains("folder changed") && !second.getChildFile(relative).exists(),
                "A changed ancestor symlink stops a queued render before graph installation.");
            const auto redirected = link.getChildFile("nested").getChildFile(stagedName);
            const bool markerCreated = redirected.replaceWithText("keep");
            put(intent, "stage", redirected.getFullPathName());
            cleanStagedOutputs(interrupted);
            check("durable_cleanup_preserves_redirected_stage", markerCreated && redirected.loadFileAsString() == "keep",
                "A matching stage name outside the recorded output folder remains untouched.");
            queue.run("remove", linkedRequest, engine, {}, alive);
            link.deleteFile();
           #endif
            auto damaged = job.clone(), brokenPlan = plan.clone();
            put(brokenPlan, "outputs", "truncated");
            put(damaged, "plans", juce::Array<juce::var>{brokenPlan});
            save(vault.getChildFile(jobId), damaged);
            const auto refused = queue.run("list", {}, engine, {}, alive);
            check("durable_rejects_malformed_retained_outputs", !static_cast<bool>(refused["success"])
                && refused["error"].toString().contains("output plan") && copied.existsAsFile(),
                "Unreadable range outputs stop discovery and leave recovery media intact.");
            save(vault.getChildFile(jobId), job);
        }
        {
            auto missing = job.clone();
            missing.getDynamicObject()->removeProperty("encoderPath");
            missing.getDynamicObject()->removeProperty("encoderSha256");
            bool sameRateAccepted = false;
            try { validate(vault.getChildFile(jobId), missing); sameRateAccepted = true; }
            catch (const juce::String&) {}
            check("durable_same_rate_without_encoder", sameRateAccepted,
                  "Same-rate WAV snapshots do not depend on an uncaptured FFmpeg.");
            auto changedOptions = options.clone();
            put(changedOptions, "sampleRate", 44100);
            put(missing, "options", changedOptions);
            save(vault.getChildFile(jobId), missing);
            const auto refused = queue.run("prepare", request, engine, {}, alive);
            check("durable_missing_src_encoder_rejected_before_graph",
                  !static_cast<bool>(refused["success"]) && refused["error"].toString().contains("recapture")
                      && refused["error"].toString().contains("sample-rate conversion"),
                  "A 48 kHz source to 44.1 kHz WAV requires a captured FFmpeg, even if one is now installed.");
            save(vault.getChildFile(jobId), job);
        }
        if (OpenStudioFFmpeg::findExecutable().existsAsFile()) {
            auto modified = job.clone();
            put(modified, "encoderSha256", "changed");
            save(vault.getChildFile(jobId), modified);
            const auto refused = queue.run("prepare", request, engine, {}, alive);
            check("durable_changed_encoder_rejected_before_graph",
                  !static_cast<bool>(refused["success"]) && refused["error"].toString().contains("FFmpeg"),
                  "Reopening a job with a mismatched FFmpeg fingerprint fails before loading its graph.");
            save(vault.getChildFile(jobId), job);
        }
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
        const bool nativeReadable=juce::String(format)=="mp3"||juce::String(format)=="raw"
                                  || (reader && reader->lengthInSamples==4800 && reader->numChannels==2);
        check("durable_shared_master_encode_"+juce::String(format),pass&&encoded.getSize()>0&&nativeReadable,"File/length invariants only; subjective quality not asserted.");
    }
    if(root.isAChildOf(parent)&&root.getFileName().startsWith("os-render-")&&!root.isSymbolicLink())root.deleteRecursively();
}
