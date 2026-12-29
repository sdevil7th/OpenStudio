#include "ProductionTools.h"
#include "ProductionDataRoot.h"
#include "AIRuntimeSession.h"
#include "AIHardwareProbe.h"
#include "RuntimeLocation.h"
#include "LocalSpeech.h"
#include "VoiceCloning.h"
#include "CollaborationPrototype.h"
#include "ProjectMedia.h"
#include "ProjectFileStore.h"
#include "FFmpegLocator.h"
#include "OwnedChildProcess.h"
#include "JsonEnvelope.h"
#include <algorithm>
#include <array>
#include <cmath>
#include <regex>
#include <map>
#include <set>
#include <deque>
#include <stdexcept>
#include <filesystem>
#include "VideoDeliverySpace.h"
#if JUCE_WINDOWS
 #ifndef NOMINMAX
  #define NOMINMAX
 #endif
 #include <windows.h>
#elif JUCE_LINUX
 #include <sys/syscall.h>
 #include <fcntl.h>
 #include <unistd.h>
#elif JUCE_MAC
 #include <stdio.h>
#endif

namespace {
juce::var object() { return juce::var(new juce::DynamicObject()); }
void put(juce::var& v, const char* k, const juce::var& x) { v.getDynamicObject()->setProperty(k, x); }
[[noreturn]] void fail(const juce::String& s) { throw std::runtime_error(s.toStdString()); }
juce::String identity(const juce::var& v) {
    const auto id = v.toString().toLowerCase();
    if (id.length() != 36 || !id.containsOnly("0123456789abcdef-")) fail("Invalid project/version identity.");
    return id;
}
juce::File vault(const juce::var& options) {
    return juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory).getChildFile("OpenStudio/Versions").getChildFile(identity(options["projectId"]));
}
juce::var metadata(const juce::File& entry, const juce::String& projectId) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) fail("Invalid version directory.");
    const auto file = entry.getChildFile("version.json");
    if (!file.existsAsFile() || file.isSymbolicLink() || file.getSize() > 16384) fail("Incomplete version metadata.");
    auto data = juce::JSON::parse(file);
    const auto relative = data["relativeProject"].toString();
    const auto project = entry.getChildFile(relative);
    if (!data.isObject() || data["projectId"].toString() != projectId || data["id"].toString() != entry.getFileName()
        || relative.isEmpty() || juce::File::isAbsolutePath(relative) || !project.isAChildOf(entry) || project.isSymbolicLink() || !project.existsAsFile()) fail("Invalid or missing version snapshot.");
    put(data, "projectPath", project.getFullPathName());
    return data;
}
struct ProcessResult { juce::MemoryBlock output; int exit = -1; };
ProcessResult process(const juce::StringArray& args, const std::atomic<bool>& cancelled, size_t limit = 2 * 1024 * 1024, int seconds = 600) {
    OwnedChildProcess child;
    if (!child.start(args)) fail("Could not start the bundled/system FFmpeg tool.");
    ProcessResult result; const auto began = juce::Time::getMillisecondCounterHiRes();
    bool timedOut = false, oversized = false;
    const auto drain = [&] {
        char block[16384]; int count = 0;
        while ((count = child.readProcessOutput(block, sizeof(block))) > 0) {
            if (result.output.getSize() + static_cast<size_t>(count) <= limit) result.output.append(block, static_cast<size_t>(count));
            else oversized = true;
        }
    };
    while (child.isRunning()) {
        drain(); timedOut = juce::Time::getMillisecondCounterHiRes() - began > seconds * 1000.0;
        if (cancelled.load() || timedOut || oversized) { if (child.terminateAndWait(1000)) break; }
        juce::Thread::sleep(10);
    }
    drain();
    if (cancelled.load()) fail("Production task cancelled.");
    if (timedOut || oversized) fail("The media tool exceeded its processing/output limit.");
    result.exit = static_cast<int>(child.getExitCode()); return result;
}
juce::File media(const juce::var& options) {
    const auto path = options["filePath"].toString();
    if (!juce::File::isAbsolutePath(path) || !juce::File(path).existsAsFile()) fail("Choose an existing local media file.");
    return juce::File(path);
}
#include "HubModels.inc"
#include "LinkedVideoIdentity.inc"
#include "LinkedVideoImport.inc"
#include "VideoPlayback.inc"
#include "VideoThumbnailBatch.inc"
#include "VideoExport.inc"
#include "DialogueMicPair.inc"
#include "DialogueMicPairRegression.inc"
#include "VideoExportRegression.inc"
juce::var finiteText(const juce::var& value) {
    const auto text = value.toString().trim();
    if (text.isEmpty() || text.containsIgnoreCase("inf") || text.containsIgnoreCase("nan")) return {};
    const auto number = text.getDoubleValue(); return std::isfinite(number) ? juce::var(number) : juce::var();
}
}

namespace {
std::mutex dubPreviewMutex;
std::map<juce::String,std::unique_ptr<juce::TemporaryFile>> dubPreviews;
void releaseDubPreview(const juce::String& key) {
    std::lock_guard<std::mutex> lock(dubPreviewMutex);
    dubPreviews.erase(key);
}
}
juce::var ProductionTools::library(const juce::String& action, const juce::var& options, const std::atomic<bool>* cancellation) {
    try {
        if(action=="hubModelStatus") return HubModels::status(options["model"].toString());
        if(action=="dubPreviewRelease"){releaseDubPreview(options["token"].toString());auto result=object();put(result,"success",true);return result;}
        if (action=="linkedPictureStat") return linkedPictureStat(options);
        if(action=="videoExportCapabilities")return videoExportCapabilities();
        if(action=="linkedPictureCodec") {
            const auto source=media(options);
            if(source.getSize()!=static_cast<juce::int64>(options["sourceBytes"]) ||
               source.getLastModificationTime().toMilliseconds()!=static_cast<juce::int64>(options["sourceModified"]))
                fail("The original picture changed. Reimport it before exporting.");
            const int stream=static_cast<int>(options["videoStream"]);
            if(stream<0||stream>1024)fail("Invalid picture stream.");
            const auto probe=videoProbeExecutable(OpenStudioFFmpeg::findExecutable());
            const std::atomic<bool> cancelled{false};
            const auto inspected=process({probe.getFullPathName(),"-v","quiet","-protocol_whitelist","file,pipe","-select_streams",
                juce::String(stream),"-show_entries","stream=codec_type,codec_name","-of","json",source.getFullPathName()},cancelled,65536,15);
            const auto metadata=juce::JSON::parse(inspected.output.toString());
            const auto& picture=metadata["streams"][0];
            if(inspected.exit!=0||picture["codec_type"].toString()!="video"||picture["codec_name"].toString().isEmpty())fail("Unable to inspect the original picture codec.");
            auto result=object(); put(result,"success",true);put(result,"codec",picture["codec_name"]);return result;
        }
        if(action.startsWith("videoPlayback")) return videoPlaybackRequest(action,options);
        if(action.startsWith("collab"))return CollaborationPrototype::request(action,options);
        if(action.startsWith("speech"))return LocalSpeech::library(action,options);
        if (action == "videoThumbnailBatch" || action == "videoFrame") {
            const std::atomic<bool> running { false };
            const auto& cancelled = cancellation != nullptr ? *cancellation : running;
            return action == "videoThumbnailBatch" ? videoThumbnailBatch(options, cancelled) : run("videoFrame", options, {}, cancelled);
        }
        const auto root = vault(options); const auto projectId = identity(options["projectId"]);
        if (action == "list") {
            juce::Array<juce::var> entries;
            for (const auto& dir : root.findChildFiles(juce::File::findDirectories, false)) {
                if (entries.size() >= 64) fail("The version library exceeds 64 entries.");
                try { identity(dir.getFileName()); entries.add(metadata(dir, projectId)); } catch (const std::exception&) { /* Incomplete writes are not published entries. */ }
            }
            auto result = object(); put(result, "success", true); put(result, "entries", entries); return result;
        }
        if (action == "get") { auto result = object(); put(result, "success", true); put(result, "entry", metadata(root.getChildFile(identity(options["id"])), projectId)); return result; }
        fail("Unknown version library action.");
    } catch (const std::exception& error) { auto result = object(); put(result, "success", false); put(result, "error", juce::String::fromUTF8(error.what())); return result; }
}

juce::var ProductionTools::run(const juce::String& mode, const juce::var& options, const juce::File& workspace, const std::atomic<bool>& cancelled, const AudioRender& render, const Progress& progress) {
    if(mode=="hubModelSetup" || mode=="hubModelRun") return HubModels::execute(mode=="hubModelSetup",options,workspace,cancelled,progress);
    if(mode=="dialogueSplitMicrophones")return splitDialogueMicrophones(options,workspace,cancelled);
    if(mode=="speechDesignSetup"||mode=="speechVoiceDesign")return VoiceCloning::design(mode,options,workspace,cancelled);
    if(mode=="pictureDialogueDraft"||mode=="speechCloneAsrSetup"||mode=="speechCloneTranscribe"||mode=="dialogueAlignWords")return VoiceCloning::transcription(mode,options,workspace,cancelled);
    if(mode=="cueTranslationSetup"||mode=="cueTranslate")return VoiceCloning::translateCue(mode,options,workspace,cancelled);
    if(mode=="dubPreview"){
        const auto start=exportNumber(options["start"],0,86400),end=exportNumber(options["end"],0,86400);
        const auto items=options["deliveryItems"];
        if(!render || end<=start || end-start>60 || !items.isArray() || items.size()<1 || items.size()>4096)fail("Select up to 60 seconds of placed audio to audition.");
        auto file=std::make_unique<juce::TemporaryFile>(".wav");
        if(!render("selected_items_master",start,end,file->getFile(),cancelled,items)||cancelled.load())fail("The preview selection changed, has unsupported routing or was cancelled.");
        auto result=object();const auto token=juce::Uuid().toString();
        put(result,"success",true);put(result,"filePath",file->getFile().getFullPathName());put(result,"token",token);
        std::lock_guard<std::mutex> lock(dubPreviewMutex);
        if(dubPreviews.size()>=8)fail("Close an active dub preview before starting another.");
        dubPreviews.emplace(token,std::move(file));return result;
    }
    if(mode=="videoExport")return exportLinkedVideo(options,workspace,cancelled,render,progress);
    if(mode=="linkedVideoImport")return importLinkedVideo(options,cancelled);
    if(mode=="speechBatchRun")return LocalSpeech::batch(options,cancelled);
    if(mode=="speechRepair")return LocalSpeech::repair(options,cancelled);
    if(mode=="speechFit")return LocalSpeech::fit(options,cancelled);
    if(mode=="speechStockSetup")return LocalSpeech::setupStock(options,cancelled);
    if(mode=="speechSynthesize")return LocalSpeech::synthesize(options,cancelled);
    if(mode=="speechCloneUninstall")return VoiceCloning::uninstall(options,cancelled);
    if(mode=="speechCloneSetup")
    {
        if(!options["confirmed"].isBool()||!static_cast<bool>(options["confirmed"]))fail("Confirm the cloning model/runtime download explicitly.");
        return VoiceCloning::setup(options,workspace,cancelled);
    }
    if (cancelled.load()) fail("Production task cancelled.");
    if (mode == "versionCreate") {
        const auto root = vault(options), entry = root.getChildFile(identity(options["versionId"]));
        const auto name = options["name"].toString().trim(), note = options["note"].toString();
        const auto json = options["json"].toString(); const auto projectId = identity(options["projectId"]);
        if (name.isEmpty() || name.length() > 120 || note.length() > 4000 || !hasBoundedJsonEnvelope(json, 16 * 1024 * 1024)) fail("Invalid version name or snapshot (16 MiB maximum).");
        auto document = juce::JSON::parse(json);
        if (!document["tracks"].isArray() || document["projectPersistentId"].toString().toLowerCase() != projectId) fail("The snapshot belongs to another project.");
        juce::InterProcessLock lock("OpenStudio-version-" + projectId); const juce::InterProcessLock::ScopedLockType scoped(lock);
        if (!scoped.isLocked()) fail("The version library is busy.");
        if (entry.exists()) { auto result = object(); put(result, "success", true); put(result, "entry", metadata(entry, projectId)); return result; }
        if (root.findChildFiles(juce::File::findDirectories, false).size() >= 64) fail("The version library is full (64 retained versions).");
        if (!entry.createDirectory()) fail("Could not create a version directory.");
        // ProjectMedia owns staged copies and never rewrites source media.
        const auto sourcePath = options["sourceProject"].toString();
        const auto collected = ProjectMedia::collect(json, sourcePath.isEmpty() ? juce::File() : juce::File(sourcePath), entry, document["projectName"].toString());
        if (!static_cast<bool>(collected["success"])) { entry.deleteFile(); fail(collected["error"].toString()); }
        if (cancelled.load()) {
            if (entry.isAChildOf(root) && entry.getFileName() == identity(options["versionId"]) && !entry.isSymbolicLink()) entry.deleteRecursively();
            fail("Production task cancelled before version publication.");
        }
        const juce::File project(collected["projectPath"].toString());
        auto data = object(); put(data, "id", entry.getFileName()); put(data, "projectId", projectId); put(data, "name", name); put(data, "note", note);
        put(data, "createdAt", juce::Time::currentTimeMillis()); put(data, "relativeProject", project.getRelativePathFrom(entry)); put(data, "copied", collected["copied"]); put(data, "limitations", collected["limitations"]);
        if (!ProjectFileStore::saveJsonDocument(entry.getChildFile("version.json"), juce::JSON::toString(data))) fail("The collected snapshot remains on disk, but version metadata could not be published.");
        auto result = object(); put(result, "success", true); put(result, "entry", metadata(entry, projectId)); put(result, "published", true); return result;
    }
    if (mode == "textRead" || mode == "textWrite") {
        const auto path = options["filePath"].toString(); const juce::File file(path);
        if (!juce::File::isAbsolutePath(path) || !(file.hasFileExtension("srt;lrc;musicxml;xml;osreview;json") || (mode=="textRead" && file.hasFileExtension("csv")))) fail("Choose a supported text exchange file.");
        auto result = object();
        if (mode == "textRead") {
            if (!file.existsAsFile() || file.getSize() > 2 * 1024 * 1024) fail("Text exchange files must be at most 2 MiB.");
            put(result, "text", file.loadFileAsString());
        } else {
            const auto text = options["text"].toString();
            if (text.getNumBytesAsUTF8() > 2 * 1024 * 1024 || !file.getParentDirectory().isDirectory()) fail("Invalid text destination or size.");
            juce::TemporaryFile temporary(file);
            if (!temporary.getFile().replaceWithText(text, false, false, "\n") || cancelled.load() || !temporary.overwriteTargetFileWithTemporary()) fail("Text file was not published.");
            put(result, "filePath", path); put(result, "published", true);
        }
        put(result, "success", true); return result;
    }
    if (mode == "scoreRead") {
        const auto file = media(options);
        if (!file.hasFileExtension("musicxml;xml") || file.getSize() > 2 * 1024 * 1024) fail("Choose an uncompressed MusicXML file of at most 2 MiB.");
        return parseScore(file.loadFileAsString());
    }
    const auto file = media(options), ffmpeg = OpenStudioFFmpeg::findExecutable();
    if (!ffmpeg.existsAsFile()) fail("FFmpeg is unavailable. Repair the bundled runtime or install the supported system FFmpeg.");
    auto result = object(); put(result, "success", true); put(result, "filePath", file.getFullPathName());
    if (mode == "videoProbe") {
        const auto response = process({ ffmpeg.getFullPathName(), "-hide_banner", "-nostdin", "-protocol_whitelist", "file,pipe", "-i", file.getFullPathName() }, cancelled, 1024 * 1024, 20);
        const std::string output(response.output.toString().toStdString()); std::smatch match;
        if (!std::regex_search(output, match, std::regex(R"(Duration: (\d+):(\d+):(\d+(?:\.\d+)?))"))) fail("The video duration could not be read.");
        const double duration = std::stod(match[1]) * 3600 + std::stod(match[2]) * 60 + std::stod(match[3]);
        const auto video = output.find("Video:"); if (video == std::string::npos) fail("This file has no video stream.");
        const auto line = output.substr(video, output.find('\n', video) - video);
        if (!std::regex_search(line, match, std::regex(R"((?:^|[ ,])(\d{2,5})x(\d{2,5})(?:[ ,\[]))"))) fail("Unsupported video dimensions.");
        const int width = std::stoi(match[1]), height = std::stoi(match[2]);
        if (!std::regex_search(line, match, std::regex(R"((\d+(?:\.\d+)?) fps)"))) fail("Unsupported/unknown video frame rate.");
        const double fps = std::stod(match[1]);
        if (width > 16384 || height > 16384 || duration <= 0 || duration > 86400 || fps < 1 || fps > 240) fail("Video exceeds the supported reference bounds.");
        put(result, "width", width); put(result, "height", height); put(result, "durationSeconds", duration); put(result, "fps", fps); return result;
    }
    if (mode == "videoFrame") {
        const double time = static_cast<double>(options["time"]);
        if (!std::isfinite(time) || time < 0 || time > 86400) fail("Invalid video frame time.");
        const bool absolute=static_cast<bool>(options["absoluteTimestamp"]);
        if(absolute && (file.getSize()!=static_cast<juce::int64>(options["sourceBytes"]) || file.getLastModificationTime().toMilliseconds()!=static_cast<juce::int64>(options["sourceModified"])))fail("Linked video changed. Relink/reimport the source before previewing it.");
        const int stream=static_cast<int>(options["stream"]);
        if(absolute && (stream<0 || stream>1024))fail("Invalid video stream.");
        // This process returns a binary JPEG over the combined output pipe.
        juce::StringArray args{ ffmpeg.getFullPathName(), "-hide_banner", "-nostdin", "-v", "quiet" };
        if(static_cast<bool>(options["thumbnail"]))args.addArray({"-threads","1","-filter_threads","1"});
        const bool thumbnail=static_cast<bool>(options["thumbnail"]);
        const auto dimensions = thumbnail ? "160:90:force_original_aspect_ratio=decrease"
                                          : "640:360:force_original_aspect_ratio=decrease";
        juce::String filter;
        if(absolute){
            addSampledVideoInput(args,file,stream,time);
            // Request one frame at the specified instant. A high output rate
            // avoids EOF rounding away the final picture on a short segment.
            const auto geometry=linkedDisplayGeometry(file,stream,cancelled);
            filter=geometry.filters()+videoSamplingFilter(time,"1000",thumbnail)+","+geometry.previewScale(dimensions, true);
        } else {
            args.addArray({"-ss",juce::String(time,9),"-protocol_whitelist","file,pipe","-i",file.getFullPathName(),"-map","0:v:0"});
            filter=juce::String("scale=")+dimensions;
        }
        args.addArray({"-frames:v","1","-vf",filter,"-an","-threads","1","-f","image2pipe","-c:v","mjpeg","pipe:1"});
        const auto frame = process(args, cancelled, 2 * 1024 * 1024, 15);
        const auto* bytes = static_cast<const unsigned char*>(frame.output.getData());
        if (frame.exit != 0 || frame.output.getSize() < 4 || bytes[0] != 255 || bytes[1] != 216) fail("FFmpeg could not decode this video frame.");
        put(result, "time", time); put(result, "image", "data:image/jpeg;base64," + juce::Base64::toBase64(frame.output.getData(), frame.output.getSize())); return result;
    }
    if (mode == "deliveryAnalyze") {
        juce::AudioFormatManager formats; formats.registerBasicFormats(); std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(file));
        if (!reader || reader->lengthInSamples < 1 || reader->sampleRate <= 0 || reader->numChannels < 1 || reader->numChannels > 8) fail(juce::String::fromUTF8("Analyze a readable 1–8 channel audio file."));
        const auto duration = static_cast<double>(reader->lengthInSamples) / reader->sampleRate;
        if (duration > 7200) fail("Delivery analysis supports complete files up to two hours.");
        const auto size = file.getSize(); const auto modified = file.getLastModificationTime();
        const auto measured = process({ ffmpeg.getFullPathName(), "-hide_banner", "-nostats", "-nostdin", "-protocol_whitelist", "file,pipe", "-i", file.getFullPathName(), "-map", "0:a:0", "-vn", "-sn", "-dn",
            "-af", "loudnorm=I=-23:TP=-1:LRA=7:print_format=json", "-f", "null", "-" }, cancelled);
        const auto log = measured.output.toString(); const int start = log.lastIndexOfChar('{'), end = log.lastIndexOfChar('}');
        if (measured.exit != 0 || start < 0 || end <= start || size != file.getSize() || modified != file.getLastModificationTime()) fail("The complete file could not be measured, or changed during analysis.");
        const auto values = juce::JSON::parse(log.substring(start, end + 1));
        if (!values.hasProperty("input_i") || !values.hasProperty("input_tp") || !values.hasProperty("input_lra")) fail("Incomplete FFmpeg loudness results.");
        put(result, "integrated", finiteText(values["input_i"])); put(result, "truePeak", finiteText(values["input_tp"])); put(result, "range", finiteText(values["input_lra"]));
        put(result, "channels", static_cast<int>(reader->numChannels)); put(result, "sampleRate", reader->sampleRate); put(result, "bits", static_cast<int>(reader->bitsPerSample));
        put(result, "durationSeconds", duration); const auto sourceHash = juce::SHA256(file).toHexString();
        if (size != file.getSize() || modified != file.getLastModificationTime()) fail("The source changed while its identity was captured.");
        put(result, "sourceSha256", sourceHash);
        put(result, "metadata", reader->metadataValues.getDescription()); put(result, "method", "FFmpeg loudnorm input measurement; full file; no output audio written");
        put(result, "layoutWarning", "Channel count alone does not qualify channel order, speaker routing, object metadata or immersive delivery. Verify the exported layout in the recipient.");
        return result;
    }
    juce::ignoreUnused(workspace); fail("Unknown production task.");
}

namespace {
double xmlNumber(const juce::XmlElement& parent, const char* tag, double fallback = 0) {
    const auto text = parent.getChildElementAllSubText(tag, juce::String(fallback)).trim().toStdString();
    size_t used = 0; double value = 0;
    try { value = std::stod(text, &used); } catch (...) { fail("Invalid MusicXML numeric value."); }
    if (used != text.size() || !std::isfinite(value)) fail("Invalid MusicXML numeric value."); return value;
}
int xmlInteger(const juce::XmlElement& parent, const char* tag, int minimum, int maximum, int fallback = 0) {
    const double value = xmlNumber(parent, tag, fallback);
    if (value < minimum || value > maximum || value != std::floor(value)) fail("Invalid MusicXML integer: " + juce::String(tag));
    return static_cast<int>(value);
}
void boundedXml(const juce::String& source) {
    const auto text = source.toStdString(); size_t pos = 0; int depth = 0, nodes = 0;
    while ((pos = text.find('<', pos)) != std::string::npos) {
        if (text.compare(pos, 4, "<!--") == 0) { pos = text.find("-->", pos + 4); if (pos == std::string::npos) fail("Unclosed XML comment."); pos += 3; continue; }
        if (text.compare(pos, 2, "<?") == 0) { pos = text.find("?>", pos + 2); if (pos == std::string::npos) fail("Unclosed XML header."); pos += 2; continue; }
        if (text.compare(pos, 2, "<!") == 0) fail("Unsupported XML declaration/entity.");
        const bool closing = pos + 1 < text.size() && text[pos + 1] == '/'; char quote = 0; auto end = pos + 1;
        for (; end < text.size(); ++end) { const char c = text[end]; if (quote) { if (c == quote) quote = 0; } else if (c == '"' || c == '\'') quote = c; else if (c == '>') break; }
        if (end == text.size()) fail("Unclosed XML element.");
        if (closing) --depth; else if (end == 0 || text[end - 1] != '/') ++depth;
        if (depth < 0 || depth > 48 || ++nodes > 100000) fail("MusicXML exceeds the structural limit."); pos = end + 1;
    }
    if (depth != 0) fail("Unbalanced MusicXML.");
}
}
juce::var ProductionTools::parseScore(const juce::String& input) {
    auto xml = input;
    if (xml.getNumBytesAsUTF8() > 2 * 1024 * 1024 || xml.contains("<!ENTITY")) fail("MusicXML size/entities are unsupported.");
    const int declaration = xml.indexOf("<!DOCTYPE");
    if (declaration >= 0) {
        const int end = xml.indexOf(declaration, ">");
        if (end < 0 || xml.substring(declaration, end).containsChar('[')) fail("Internal XML declarations are unsupported.");
        xml = xml.substring(0, declaration) + xml.substring(end + 1); // Never resolve an external DTD.
    }
    boundedXml(xml);
    auto score = juce::XmlDocument::parse(xml);
    if (!score || !score->hasTagName("score-partwise")) fail("Only uncompressed score-partwise MusicXML is supported.");
    juce::Array<juce::var> parts, tempos, issues;
    int numerator = 4, denominator = 4, totalNotes = 0, partIndex = 0;
    const auto* list = score->getChildByName("part-list");
    if (!list) fail("MusicXML has no part list.");
    const auto tempo = [&tempos](double beat, double bpm) {
        if (beat < 0 || beat > 65536 || bpm < 20 || bpm > 999) fail("Unsupported score tempo position/value.");
        for (const auto& old : tempos) if (std::abs(static_cast<double>(old["beat"]) - beat) < 1e-7) {
            if (std::abs(static_cast<double>(old["tempo"]) - bpm) > 1e-7) fail("Conflicting tempo directions across parts."); return;
        }
        auto change = object(); put(change, "beat", beat); put(change, "tempo", bpm); tempos.add(change);
    };
    juce::StringArray partIds;
    for (auto* part : score->getChildWithTagNameIterator("part")) {
        if (++partIndex > 32) fail("Scores support at most 32 parts.");
        const auto partId = part->getStringAttribute("id");
        if (partId.isEmpty() || partIds.contains(partId)) fail("Invalid/duplicate score part identity."); partIds.add(partId);
        juce::String name = partId; int channel = 1;
        for (const auto* definition : list->getChildWithTagNameIterator("score-part")) if (definition->getStringAttribute("id") == partId) {
            name = definition->getChildElementAllSubText("part-name", partId).substring(0, 200);
            if (const auto* instrument = definition->getChildByName("midi-instrument")) channel = xmlInteger(*instrument, "midi-channel", 1, 16, 1);
        }
        if (channel < 1 || channel > 16) fail("Invalid score MIDI channel.");
        juce::Array<juce::var> notes; std::map<juce::String, int> ties; double divisions = 1, base = 0; int measureIndex = 0;
        for (const auto* measure : part->getChildWithTagNameIterator("measure")) {
            if (++measureIndex > 2048) fail("Score exceeds 2048 measures.");
            if (const auto* attributes = measure->getChildByName("attributes")) {
                if (attributes->getChildByName("transpose")) fail("Export a concert-pitch score without transpose directives first.");
                divisions = xmlNumber(*attributes, "divisions", divisions);
                if (divisions < 1 || divisions > 16383) fail("Unsupported score divisions.");
                if (const auto* time = attributes->getChildByName("time")) {
                    const int n = xmlInteger(*time, "beats", 1, 32), d = xmlInteger(*time, "beat-type", 1, 64);
                    if (n < 1 || n > 32 || !juce::Array<int>{1,2,4,8,16,32,64}.contains(d)) fail("Unsupported meter.");
                    if (partIndex == 1 && measureIndex == 1) { numerator = n; denominator = d; }
                    else if (numerator != n || denominator != d) fail("Changing meters require a separate tempo/meter workflow; this score was not imported.");
                }
            }
            double cursor = 0, furthest = 0, lastStart = 0;
            for (const auto* element : measure->getChildIterator()) {
                if (element->hasTagName("backup") || element->hasTagName("forward")) {
                    const double duration = xmlNumber(*element, "duration") / divisions;
                    if (duration <= 0) fail("Invalid score cursor duration.");
                    cursor += element->hasTagName("backup") ? -duration : duration;
                    if (cursor < -1e-7) fail("Score backup precedes its measure."); furthest = juce::jmax(furthest, cursor); continue;
                }
                if (element->hasTagName("barline") && (element->getChildByName("repeat") || element->getChildByName("ending"))) fail("Expand repeats/endings in the source score first.");
                if (element->hasTagName("direction")) {
                    if (const auto* sound = element->getChildByName("sound")) {
                        if (sound->hasAttribute("dacapo") || sound->hasAttribute("dalsegno") || sound->hasAttribute("tocoda")) fail("Expand score navigation before import.");
                        if (sound->hasAttribute("tempo")) {
                            juce::XmlElement numeric("number"); numeric.createNewChildElement("value")->addTextElement(sound->getStringAttribute("tempo"));
                            tempo(base + cursor + xmlNumber(*element, "offset", 0) / divisions, xmlNumber(numeric, "value"));
                        }
                    }
                    continue;
                }
                if (!element->hasTagName("note")) continue;
                if (element->getChildByName("grace") || element->getChildByName("unpitched") || element->getChildByName("cue")) fail("Grace, cue and unpitched notes require simplification before import.");
                const double length = xmlNumber(*element, "duration") / divisions;
                if (length <= 0 || length > 256) fail("Invalid score note/rest duration.");
                const double start = element->getChildByName("chord") ? lastStart : cursor; lastStart = start;
                if (!element->getChildByName("chord")) cursor += length; furthest = juce::jmax(furthest, start + length);
                if (element->getChildByName("rest")) continue;
                const auto* pitch = element->getChildByName("pitch"); if (!pitch) fail("Missing pitched-note data.");
                const auto step = pitch->getChildElementAllSubText("step", ""); const int semitone = juce::String("C D EF G A B").indexOf(step);
                const int alter = xmlInteger(*pitch, "alter", -12, 12), octave = xmlInteger(*pitch, "octave", -1, 9);
                const int midi = (octave + 1) * 12 + semitone + alter;
                if (step.length() != 1 || !juce::String("CDEFGAB").contains(step) || semitone < 0 || midi < 0 || midi > 127) fail("Unsupported microtonal or out-of-range pitch.");
                const auto voice = element->getChildElementAllSubText("voice", "1"), staff = element->getChildElementAllSubText("staff", "1");
                const auto key = voice + ":" + staff + ":" + juce::String(midi);
                bool begins = false, ends = false;
                for (const auto* tie : element->getChildWithTagNameIterator("tie")) { begins |= tie->getStringAttribute("type") == "start"; ends |= tie->getStringAttribute("type") == "stop"; }
                if (ends) {
                    const auto found = ties.find(key); if (found == ties.end()) fail("Unmatched score tie.");
                    auto& note = notes.getReference(found->second);
                    if (std::abs(static_cast<double>(note["startBeat"]) + static_cast<double>(note["lengthBeats"]) - base - start) > 1e-6) fail("Noncontiguous score tie.");
                    put(note, "lengthBeats", static_cast<double>(note["lengthBeats"]) + length); if (!begins) ties.erase(found);
                } else {
                    if (ties.count(key) || ++totalNotes > 8192) fail("Overlapping ties or score note count exceeds 8192.");
                    auto note = object(); put(note, "pitch", midi); put(note, "startBeat", base + start); put(note, "lengthBeats", length); put(note, "channel", channel); put(note, "velocity", 90); notes.add(note);
                    if (begins) ties.emplace(key, notes.size() - 1);
                }
            }
            const double bar = numerator * 4.0 / denominator;
            if (furthest > bar + 1e-6) fail("A score measure exceeds its declared meter.");
            base += measure->getBoolAttribute("implicit") ? furthest : bar;
            if (base > 65536) fail("Score exceeds the supported length.");
        }
        if (!ties.empty()) fail("The score has unfinished ties.");
        auto item = object(); put(item, "name", name); put(item, "notes", notes); parts.add(item);
    }
    if (parts.isEmpty() || totalNotes == 0) fail("The score has no supported pitched notes.");
    auto result = object(); put(result, "success", true); put(result, "parts", parts); put(result, "tempos", tempos);
    put(result, "numerator", numerator); put(result, "denominator", denominator);
    put(result, "title", score->getChildElementAllSubText("movement-title", "Imported score").substring(0, 256));
    issues.add("Concert pitch and performance durations only. Repeats, transposition, grace/unpitched notes and changing meters are rejected. Engraving, expressive articulations/dynamics, lyrics, CC and plugin maps are not imported; connect ordinary MIDI to instruments and use Articulation Maps after insertion.");
    if (tempos.isEmpty()) issues.add("No sound tempo was supplied; score playback uses 120 BPM.");
    put(result, "issues", issues); return result;
}

juce::var ProductionTools::regression() {
    const auto temporary = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("openstudio-production-qa-" + juce::Uuid().toString()); temporary.createDirectory();
    juce::Array<juce::var> checks; const auto check = [&checks](const char* name, bool pass) { auto c = object(); put(c, "name", name); put(c, "status", pass ? "pass" : "fail"); checks.add(c); };
    const std::atomic<bool> cancelled { false }; juce::File ownedVault;
    try {
        checkDialogueMicrophones(temporary, check);
        {
            const auto base = temporary.getChildFile("deformer-v1");
            const auto receipt = base.getChildFile("installed.json");
            const auto staged = base.getChildFile("pack-b");
            auto populate = [](const juce::File& path) {
                for (const auto* relative : {"deformer_m.pt", "DeFormer.zip", "deformer/inference.py", HubModels::interpreter})
                {
                    auto file = path.getChildFile(relative);
                    if (file.getParentDirectory().createDirectory().failed() || !file.replaceWithData("x", 1))
                        return false;
                }
                return true;
            };
            auto record = juce::JSON::parse(R"({"format":1,"model":"deformer","sizes":{"deformer_m.pt":1,"DeFormer.zip":1,"deformer/inference.py":1}})");
            auto selects = [&](const juce::File& expected) {
                juce::File runtime;
                return receipt.replaceWithText(juce::JSON::toString(record))
                    && static_cast<bool>(HubModels::readStatus("deformer", base, &runtime)["ready"])
                    && runtime == expected.getChildFile(HubModels::interpreter);
            };
            check("hub_legacy_ignores_incomplete_repair", populate(base) && staged.createDirectory().wasOk() && selects(base));
            put(record, "format", 2);
            put(record, "slot", "pack-b");
            check("hub_unpublished_slot_unavailable", !selects(staged));
            check("hub_repair_selects_matching_interpreter", populate(staged) && selects(staged));
            put(record, "slot", "../deformer-v1");
            check("hub_receipt_rejects_path", receipt.replaceWithText(juce::JSON::toString(record))
                && !static_cast<bool>(HubModels::readStatus("deformer", base, nullptr)["ready"]));
        }
        const juce::String score = R"(<score-partwise version="4.0"><movement-title>Fixture</movement-title><part-list><score-part id="P1"><part-name>Strings</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>960</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><direction><direction-type><words>Tempo</words></direction-type><sound tempo="120"/></direction><note><pitch><step>C</step><octave>4</octave></pitch><duration>3840</duration><tie type="start"/><voice>1</voice></note><backup><duration>3840</duration></backup><note><pitch><step>E</step><octave>4</octave></pitch><duration>960</duration><voice>2</voice></note><note><rest/><duration>2880</duration><voice>2</voice></note></measure><measure number="2"><direction><direction-type><words>Tempo</words></direction-type><sound tempo="60"/></direction><note><pitch><step>C</step><octave>4</octave></pitch><duration>1920</duration><tie type="stop"/><voice>1</voice></note><note><rest/><duration>1920</duration></note></measure></part></score-partwise>)";
        const auto parsed = parseScore(score); const auto notes = parsed["parts"][0]["notes"];
        check("score_reads_voices_rests_and_cross_measure_ties", notes.size() == 2 && static_cast<int>(notes[0]["pitch"]) == 60 && static_cast<double>(notes[0]["lengthBeats"]) == 6);
        check("score_preserves_beat_tempo_changes", parsed["tempos"].size() == 2 && static_cast<double>(parsed["tempos"][1]["beat"]) == 4 && static_cast<double>(parsed["tempos"][1]["tempo"]) == 60);
        const auto pickup = parseScore(R"(<score-partwise><part-list><score-part id="P"><part-name>Pickup</part-name></score-part></part-list><part id="P"><measure implicit="yes"><attributes><divisions>480</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><pitch><step>C</step><octave>4</octave></pitch><duration>240</duration></note><note><chord/><pitch><step>E</step><octave>4</octave></pitch><duration>240</duration></note><note><rest/><duration>240</duration></note></measure><measure><note><pitch><step>G</step><octave>4</octave></pitch><duration>480</duration></note></measure></part></score-partwise>)");
        check("score_chord_does_not_advance_cursor", static_cast<double>(pickup["parts"][0]["notes"][0]["startBeat"]) == static_cast<double>(pickup["parts"][0]["notes"][1]["startBeat"]));
        check("score_pickup_preserves_next_measure_position", static_cast<double>(pickup["parts"][0]["notes"][2]["startBeat"]) == 1.0);
        check("score_never_resolves_external_doctype", parseScore("<!DOCTYPE score-partwise PUBLIC \"fixture\" \"https://invalid.example/score.dtd\">" + score)["success"]);
        bool rejected = false;
        try { parseScore("<!DOCTYPE score-partwise [<!ENTITY x SYSTEM \"file:///private\">]>" + score); } catch (const std::exception&) { rejected = true; }
        check("score_rejects_internal_and_external_entities", rejected);
        rejected = false; try { parseScore(score.replace("<measure number=\"2\">", "<measure number=\"2\"><attributes><time><beats>3</beats><beat-type>4</beat-type></time></attributes>")); } catch (const std::exception&) { rejected = true; }
        check("score_rejects_changing_meter_without_partial_import", rejected);
        for (const auto& invalid : juce::StringArray {
            score.replace("<beats>4</beats>", "<beats>3.5</beats>"),
            score.replace("<beat-type>4</beat-type>", "<beat-type>4.5</beat-type>"),
            score.replace("</part-name>", "</part-name><midi-instrument><midi-channel>1.5</midi-channel></midi-instrument>"),
            score.replace("<octave>4</octave>", "<octave>1e100</octave>"),
            score.replace("<step>C</step>", "<step> </step>") }) {
            rejected = false; try { parseScore(invalid); } catch (const std::exception&) { rejected = true; }
            check("score_rejects_fractional_or_unrepresentable_integer_fields", rejected);
        }
        rejected = false; try { parseScore(score.replace("<measure number=\"2\">", "<measure number=\"2\"><barline><repeat direction=\"backward\"/></barline>")); } catch (const std::exception&) { rejected = true; }
        check("score_rejects_unexpanded_repeats", rejected);
        rejected = false; try { parseScore(juce::String::repeatedString("<a>", 60) + juce::String::repeatedString("</a>", 60)); } catch (const std::exception&) { rejected = true; }
        check("score_bounds_xml_before_recursive_parse", rejected);
        auto search = juce::File::getSpecialLocation(juce::File::currentExecutableFile).getParentDirectory();
        for (int level = 0; level < 6; ++level) {
            const auto fixture = search.getChildFile("output/items27-30-score-roundtrip.musicxml");
            if (fixture.existsAsFile()) { const auto roundtrip = parseScore(fixture.loadFileAsString()); check("frontend_musicxml_native_roundtrip", roundtrip["parts"][0]["notes"].size() == 2 && static_cast<double>(roundtrip["parts"][0]["notes"][0]["lengthBeats"]) == 6); break; }
            search = search.getParentDirectory();
        }
        const auto audio = temporary.getChildFile("voice.wav");
        { std::unique_ptr<juce::OutputStream> output(audio.createOutputStream()); juce::WavAudioFormat wav; auto writer = wav.createWriterFor(output, juce::AudioFormatWriterOptions().withSampleRate(48000).withNumChannels(2).withBitsPerSample(24));
          juce::AudioBuffer<float> buffer(2, 96000); for (int i = 0; i < buffer.getNumSamples(); ++i) { const float value = .1f * std::sin(static_cast<float>(juce::MathConstants<double>::twoPi * 440 * i / 48000)); buffer.setSample(0, i, value); buffer.setSample(1, i, value); }
          check("production_pcm_fixture", writer && writer->writeFromAudioSampleBuffer(buffer, 0, buffer.getNumSamples())); }
        const auto hash = juce::SHA256(audio).toHexString();
        auto options = object(); put(options, "filePath", audio.getFullPathName());
        const auto measured = run("deliveryAnalyze", options, temporary, cancelled);
        check("delivery_measures_complete_file_and_identity", measured["integrated"].isDouble() && static_cast<int>(measured["channels"]) == 2 && std::abs(static_cast<double>(measured["durationSeconds"]) - 2) < 1e-9 && measured["sourceSha256"].toString() == hash);
        check("delivery_writes_no_processed_audio", juce::SHA256(audio).toHexString() == hash);
        const auto movie = temporary.getChildFile("reference.mp4"), ffmpeg = OpenStudioFFmpeg::findExecutable();
        const auto created = process({ ffmpeg.getFullPathName(), "-hide_banner", "-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=c=red:s=160x90:r=25:d=1", "-an", "-c:v", "mpeg4", "-y", movie.getFullPathName() }, cancelled, 1024 * 1024, 30);
        put(options, "filePath", movie.getFullPathName()); const auto video = run("videoProbe", options, temporary, cancelled);
        check("video_reads_real_silent_movie_metadata", created.exit == 0 && static_cast<int>(video["width"]) == 160 && static_cast<int>(video["height"]) == 90 && static_cast<double>(video["fps"]) == 25);
        put(options, "time", .5); const auto frame = run("videoFrame", options, temporary, cancelled);
        check("video_decodes_bounded_actual_reference_frame", frame["image"].toString().startsWith("data:image/jpeg;base64,") && frame["image"].toString().length() > 100);
        const auto videoImports = temporary.getChildFile("linked-imports");
        const auto silentImport = importLinkedVideo(options, cancelled, videoImports);
        check("linked_silent_video_keeps_picture_without_audio_voice", !static_cast<bool>(silentImport["video"]["hasAudio"]) && static_cast<bool>(silentImport["video"]["audioRemoved"]) && static_cast<double>(silentImport["duration"]) == 1);
        const auto delayedMovie = temporary.getChildFile("delayed.mkv");
        const auto delayedCreated = process({ ffmpeg.getFullPathName(), "-hide_banner", "-v", "error", "-nostdin", "-f", "lavfi", "-i", "color=c=blue:s=160x90:r=30000/1001:d=2", "-itsoffset", "0.5", "-i", audio.getFullPathName(), "-map", "0:v:0", "-map", "1:a:0", "-c:v", "mpeg4", "-c:a", "pcm_s24le", "-output_ts_offset", "10", "-y", delayedMovie.getFullPathName() }, cancelled, 1024 * 1024, 30);
        check("linked_delayed_audio_fixture", delayedCreated.exit == 0);
        put(options, "filePath", delayedMovie.getFullPathName());
        const auto movieHash = juce::SHA256(delayedMovie).toHexString();
        const auto linked = importLinkedVideo(options, cancelled, videoImports), linkedMetadata = linked["video"];
        check("linked_preserves_rational_rate_and_original_stream_timestamps", static_cast<int>(linkedMetadata["frameRate"]["numerator"]) == 30000 && static_cast<int>(linkedMetadata["frameRate"]["denominator"]) == 1001 && std::abs(static_cast<double>(linkedMetadata["startTimestamp"])-10) < .001 && std::abs(static_cast<double>(linkedMetadata["audioStartTimestamp"])-10.5) < .001);
        juce::AudioFormatManager linkedFormats; linkedFormats.registerBasicFormats();
        std::unique_ptr<juce::AudioFormatReader> linkedReader(linkedFormats.createReaderFor(juce::File(linked["filePath"].toString())));
        juce::AudioBuffer<float> linkedPcm(2, 48000); linkedPcm.clear();
        const bool linkedRead = linkedReader && linkedReader->read(&linkedPcm, 0, 48000, 0, true, true);
        check("linked_normalized_audio_preserves_leading_gap_and_channels", linkedRead && linkedReader->sampleRate == 48000 && linkedReader->numChannels == 2 && linkedPcm.getMagnitude(0, 0, 23000) < 1e-7f && linkedPcm.getMagnitude(0, 25000, 20000) > .05f);
        check("linked_prepared_audio_matches_picture_interval", linkedReader && linkedReader->lengthInSamples == std::llround(static_cast<double>(linkedMetadata["duration"])*48000));
        check("linked_picture_duration_excludes_container_offset_and_audio_tail", std::abs(static_cast<double>(linkedMetadata["duration"])-2.002) < .002);
        auto linkedFrameOptions = object(); put(linkedFrameOptions,"filePath",delayedMovie.getFullPathName()); put(linkedFrameOptions,"time",10.6); put(linkedFrameOptions,"absoluteTimestamp",true); put(linkedFrameOptions,"stream",linkedMetadata["videoStream"]); put(linkedFrameOptions,"sourceBytes",linkedMetadata["sourceBytes"]); put(linkedFrameOptions,"sourceModified",linkedMetadata["sourceModified"]);
        check("linked_preview_seeks_absolute_picture_timestamp", run("videoFrame",linkedFrameOptions,temporary,cancelled)["image"].toString().startsWith("data:image/jpeg;base64,"));
        put(linkedFrameOptions,"sourceBytes",static_cast<juce::int64>(linkedMetadata["sourceBytes"])+1); rejected=false;
        try { run("videoFrame",linkedFrameOptions,temporary,cancelled); } catch(const std::exception&) { rejected=true; }
        check("linked_preview_rejects_replaced_source",rejected);
        check("linked_import_leaves_original_media_unchanged",juce::SHA256(delayedMovie).toHexString()==movieHash);
        const auto rampMovie=temporary.getChildFile("picture-clock.mkv");
        const auto rampMade=process({ffmpeg.getFullPathName(),"-hide_banner","-v","error","-nostdin","-f","lavfi","-i","nullsrc=s=160x90:r=30:d=2,geq=lum=16+N*3:cb=128:cr=128","-an","-c:v","mpeg4","-q:v","2","-output_ts_offset","10","-y",rampMovie.getFullPathName()},cancelled,1024*1024,30);
        check("persistent_preview_timestamp_fixture",rampMade.exit==0);
        auto playbackOptions=object();put(playbackOptions,"client",juce::Uuid().toDashedString());put(playbackOptions,"filePath",rampMovie.getFullPathName());put(playbackOptions,"width",160);put(playbackOptions,"height",90);put(playbackOptions,"fps",30);put(playbackOptions,"startTimestamp",10);put(playbackOptions,"duration",2);put(playbackOptions,"stream",0);put(playbackOptions,"sourceBytes",rampMovie.getSize());put(playbackOptions,"sourceModified",rampMovie.getLastModificationTime().toMilliseconds());
        check("preview_clock_progress_during_cold_decode_is_not_a_seek",!videoDemandJumpsForward(0,60,2000,30)&&!videoDemandJumpsForward(30,34,100,30));
        check("preview_explicit_forward_jump_is_a_seek",videoDemandJumpsForward(0,60,10,30)&&!videoDemandJumpsForward(60,3,10,30));
        auto awaitFrame=[&](double time) {
            put(playbackOptions,"time",time);juce::var result;
            for(int attempt=0;attempt<300;++attempt) { result=library("videoPlaybackFrame",playbackOptions); if(!static_cast<bool>(result["success"])||static_cast<bool>(result["ready"]))return result;juce::Thread::sleep(10); }
            return result;
        };
        for(double time : {.1,.2,.3,.4,.5,.6}) {
            const auto decoded=awaitFrame(time);juce::MemoryOutputStream binary;
            juce::Base64::convertFromBase64(binary,decoded["image"].toString().fromFirstOccurrenceOf(",",false,false));
            const auto picture=juce::ImageFileFormat::loadFrom(binary.getData(),binary.getDataSize());
            const double expected=std::floor(time*30+1e-7)*3*255/219;
            check("persistent_preview_pixels_follow_timestamp_within_one_frame",static_cast<bool>(decoded["ready"])&&picture.isValid()&&std::abs(picture.getPixelAt(80,45).getRed()-expected)<5.0);
            check("persistent_preview_reuses_decoder_across_forward_frames",static_cast<int>(decoded["decoderStarts"])==1);
        }
        const auto forward=awaitFrame(1.7), backward=awaitFrame(.1);
        check("persistent_preview_large_seek_and_loop_retire_old_frames",static_cast<bool>(forward["ready"])&&static_cast<bool>(backward["ready"])&&static_cast<int>(backward["frameIndex"])==3&&static_cast<int>(backward["decoderStarts"])>=3);
        check("persistent_preview_explicit_close_retires_owned_decoder",static_cast<bool>(library("videoPlaybackClose",playbackOptions)["success"]));
        const auto colourMovie=temporary.getChildFile("picture-colour.mkv");
        const auto colourMade=process({ffmpeg.getFullPathName(),"-hide_banner","-v","error","-nostdin","-f","lavfi","-i","color=c=red:s=640x360:r=30:d=1","-an","-c:v","mpeg4","-q:v","2","-y",colourMovie.getFullPathName()},cancelled,1024*1024,30);
        check("preview_full_resolution_colour_fixture",colourMade.exit==0);
        put(playbackOptions,"filePath",colourMovie.getFullPathName());put(playbackOptions,"width",640);put(playbackOptions,"height",360);put(playbackOptions,"startTimestamp",0);put(playbackOptions,"duration",1);put(playbackOptions,"sourceBytes",colourMovie.getSize());put(playbackOptions,"sourceModified",colourMovie.getLastModificationTime().toMilliseconds());
        const auto colourFrame=awaitFrame(.25);juce::MemoryOutputStream colourBinary;
        juce::Base64::convertFromBase64(colourBinary,colourFrame["image"].toString().fromFirstOccurrenceOf(",",false,false));
        const auto colourPicture=juce::ImageFileFormat::loadFrom(colourBinary.getData(),colourBinary.getDataSize());
        check("preview_cpu_rows_preserve_rgb_order_at_640x360",static_cast<bool>(colourFrame["ready"])&&colourPicture.getWidth()==640&&colourPicture.getHeight()==360&&colourPicture.getPixelAt(320,180).getRed()>240&&colourPicture.getPixelAt(320,180).getBlue()<10&&colourPicture.getPixelAt(320,180).getGreen()<10);
        check("preview_full_resolution_decoder_retires",static_cast<bool>(library("videoPlaybackClose",playbackOptions)["success"]));
        put(options, "filePath", movie.getFullPathName());
        put(options, "time", 8); rejected = false; try { run("videoFrame", options, temporary, cancelled); } catch (const std::exception&) { rejected = true; }
        check("video_out_of_range_decode_is_explicit_failure", rejected);
        const std::atomic<bool> stopped { true }; rejected = false; try { run("videoProbe", options, temporary, stopped); } catch (const std::exception&) { rejected = true; }
        check("production_precancel_does_not_launch", rejected);
        videoExportRegression(temporary,check);
        const auto projectId = juce::Uuid().toDashedString(), versionId = juce::Uuid().toDashedString();
        auto versionOptions = object(); put(versionOptions, "projectId", projectId); put(versionOptions, "versionId", versionId); put(versionOptions, "name", "Reviewed"); put(versionOptions, "note", "Native fixture"); put(versionOptions, "sourceProject", "");
        const auto root = vault(versionOptions); if (root.exists()) fail("Fixture library identity already exists."); ownedVault = root;
        auto doc = juce::JSON::parse(R"({"version":"1.2.0","projectName":"Fixture","tracks":[],"productionDocument":{"version":1,"voices":[{"id":"v","name":"Voice","rights":"self","evidence":"Fixture"}],"cues":[],"reviews":[],"video":null}})");
        put(doc, "projectPersistentId", projectId); put(doc["productionDocument"]["voices"].getArray()->getReference(0), "filePath", audio.getFullPathName()); put(versionOptions, "json", juce::JSON::toString(doc));
        const auto saved = run("versionCreate", versionOptions, temporary, cancelled), entry = saved["entry"]; const juce::File savedFile(entry["projectPath"].toString());
        check("version_publishes_media_inclusive_snapshot", static_cast<bool>(saved["success"]) && savedFile.existsAsFile() && static_cast<int>(entry["copied"]) == 1);
        const auto snapshotHash = juce::SHA256(savedFile).toHexString(); put(versionOptions, "name", "Do not overwrite");
        check("version_retry_is_idempotent_and_immutable", run("versionCreate", versionOptions, temporary, cancelled)["entry"]["name"].toString() == "Reviewed" && juce::SHA256(savedFile).toHexString() == snapshotHash);
        const auto list = library("list", versionOptions);
        check("version_library_scopes_owner_and_lists_only_committed_entries", static_cast<bool>(list["success"]) && list["entries"].size() == 1 && list["entries"][0]["id"].toString() == versionId);
        auto upper = versionOptions.clone(); put(upper, "projectId", projectId.toUpperCase());
        check("version_library_accepts_legacy_uuid_case", library("list", upper)["entries"].size() == 1);
        const auto resolved = juce::JSON::parse(ProjectMedia::resolveRelativePaths(savedFile.loadFileAsString(), savedFile));
        const juce::File retained(resolved["productionDocument"]["voices"][0]["filePath"].toString());
        audio.deleteFile(); check("version_media_survives_original_removal", retained.existsAsFile() && juce::SHA256(retained).toHexString() == hash);
        auto invalid = versionOptions.clone(); put(invalid, "projectId", "../escape"); check("version_path_traversal_rejected", !static_cast<bool>(library("list", invalid)["success"]));
        auto textOptions = object(); put(textOptions, "filePath", temporary.getChildFile("cue.srt").getFullPathName()); put(textOptions, "text", "1\n00:00:01,000 --> 00:00:02,000\nWords\n");
        run("textWrite", textOptions, temporary, cancelled);
        check("timed_text_file_roundtrip", run("textRead", textOptions, temporary, cancelled)["text"].toString() == textOptions["text"].toString());
    } catch (const std::exception& error) { auto c = object(); put(c, "name", "production_regression_exception"); put(c, "status", "fail"); put(c, "detail", juce::String::fromUTF8(error.what())); checks.add(c); }
    if (ownedVault != juce::File() && ownedVault.getParentDirectory().getFileName() == "Versions" && ownedVault.getFileName().length() == 36 && !ownedVault.isSymbolicLink()) ownedVault.deleteRecursively();
    temporary.deleteRecursively(); auto result = object(); put(result, "checks", checks); bool pass = true; for (const auto& c : checks) pass &= c["status"].toString() == "pass"; put(result, "overallPass", pass); return result;
}
