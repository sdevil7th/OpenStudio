#include "ProjectMedia.h"
#include "RecoveryJournal.h"
#include "ProjectFileStore.h"
#include "JsonEnvelope.h"
#include <set>
#include <map>

namespace
{
const juce::StringArray fields { "filePath", "originalFilePath", "pitchCorrectionSourceFilePath", "renderedFile", "freezeFilePath", "samplerSamplePath", "metronomeClickPath", "metronomeAccentPath" };
juce::String key(const juce::File& file)
{
    auto path = file.getFullPathName().replaceCharacter('\\', '/');
   #if JUCE_WINDOWS
    path = path.toLowerCase();
   #endif
    return path;
}
using MediaVisitor = std::function<void(juce::var&, juce::DynamicObject*)>;
void walk(juce::var& value, const MediaVisitor& apply, int depth = 0)
{
    if (depth > 48) throw juce::String("Project media nesting exceeds 48 levels");
    if (auto* array = value.getArray()) { for (auto& item : *array) walk(item, apply, depth + 1); }
    else if (auto* object = value.getDynamicObject())
    {
        auto& properties = object->getProperties();
        for (int i = 0; i < properties.size(); ++i)
        {
            auto child = properties.getValueAt(i);
            const auto field = properties.getName(i).toString();
            if (fields.contains(field) && child.isString()
                && child.toString().isNotEmpty() && !child.toString().startsWith("builtin:"))
            {
                const auto picture = field == "filePath" && object->hasProperty("sourceBytes") && object->hasProperty("sourceModified");
                apply(child, picture ? object : nullptr);
            }
            else if (child.isObject() || child.isArray()) walk(child, apply, depth + 1);
            properties.set(properties.getName(i), child);
        }
    }
}
void mediaRoots(juce::var& document, const MediaVisitor& apply)
{
    auto* object = document.getDynamicObject();
    if (object == nullptr || !document["tracks"].isArray()) throw juce::String("Invalid project document");
    for (const auto* root : { "tracks", "clipLauncher", "stemSeparations", "productionDocument" })
    {
        if (!object->hasProperty(root)) continue;
        auto value = object->getProperty(root); walk(value, apply); object->setProperty(root, value);
    }
    auto history = object->getProperty("aiGenerationHistory");
    if (auto* records = history.getArray()) for (auto& record : *records)
    {
        if (auto* candidate = record.getDynamicObject()) {
            auto artifact = candidate->getProperty("artifact"); if (artifact.isObject()) { walk(artifact, apply); candidate->setProperty("artifact", artifact); }
            auto params = candidate->getProperty("params");
            if (auto* request = params.getDynamicObject()) { auto source = request->getProperty("source"); if (source.isObject()) { walk(source, apply); request->setProperty("source", source); } }
            candidate->setProperty("params", params);
        }
    }
    if (history.isArray()) object->setProperty("aiGenerationHistory", history);
    for (const auto* field : { "metronomeClickPath", "metronomeAccentPath" })
    {
        auto value = object->getProperty(field);
        if (value.isString() && value.toString().isNotEmpty() && !value.toString().startsWith("builtin:")) { apply(value, nullptr); object->setProperty(field, value); }
    }
}
juce::File sourceFile(const juce::String& path, const juce::File& project)
{
    if (juce::File::isAbsolutePath(path)) return juce::File(path);
    if (project == juce::File()) throw juce::String("Relative source requires a saved project: ") + path;
    return project.getParentDirectory().getChildFile(path);
}
bool safeRelative(const juce::String& path)
{
    const auto normalized = path.replaceCharacter('\\', '/');
    if (normalized.isEmpty() || normalized.startsWithChar('/') || normalized.containsChar(':') || juce::File::isAbsolutePath(path)) return false;
    const auto parts = juce::StringArray::fromTokens(normalized, "/", "");
    for (const auto& part : parts)
    {
        if (part.isEmpty() || part == "." || part == ".." || part.endsWithChar('.') || part.endsWithChar(' ')
            || part.containsAnyOf("<>\"|?*")) return false;
        const auto stem = part.upToFirstOccurrenceOf(".", false, false).toUpperCase();
        if (juce::StringArray { "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9" }.contains(stem)) return false;
    }
    return true;
}
// ZIP utilities (including Finder and Explorer) can round timestamps. Rebind
// only inside the portable document, never by touching a user's media file.
using PictureHashes = std::map<juce::String, juce::String>;
void checkPortablePicture(juce::DynamicObject& picture, const juce::File& file, PictureHashes& hashes, bool collecting)
{
    const auto bytes = static_cast<juce::int64>(picture.getProperty("sourceBytes"));
    const auto saved = static_cast<juce::int64>(picture.getProperty("sourceModified"));
    const auto expected = picture.getProperty("sourceSha256").toString();
    if (bytes <= 0 || bytes > 8LL * 1024 * 1024 * 1024 || file.isSymbolicLink() || file.getSize() != bytes) return;
    const auto modified = file.getLastModificationTime().toMilliseconds();
    // Older linked clips have no digest. Enrol only the original, still-matching
    // source at collection time. Never trust a new file on extraction by size.
    if (collecting ? (expected.isNotEmpty() || saved != modified) : (expected.length() != 64 || saved == modified)) return;
    auto& digest = hashes[file.getFullPathName()];
    if (digest.isEmpty())
    {
        juce::FileInputStream input(file);
        if (!input.openedOk()) return;
        const auto actual = juce::SHA256(input).toHexString();
        if (input.getStatus().failed() || input.getPosition() != bytes || file.getSize() != bytes
            || file.getLastModificationTime().toMilliseconds() != modified) return;
        digest = actual;
    }
    if (collecting) picture.setProperty("sourceSha256", digest);
    else if (digest.equalsIgnoreCase(expected)) picture.setProperty("sourceModified", modified);
}

juce::var response(bool success, const juce::String& error = {})
{
    auto* object = new juce::DynamicObject(); object->setProperty("success", success); object->setProperty("error", error); return juce::var(object);
}
}

juce::String ProjectMedia::resolveRelativePaths(const juce::String& json, const juce::File& project)
{
    if (!hasBoundedJsonEnvelope(json)) return {};
    auto document = juce::JSON::parse(json);
    if (document["mediaPathMode"].toString() != "project-relative-v1") return json;
    if (project == juce::File()) return {};
    try
    {
        juce::Array<juce::var> relinks;
        if (const auto* origins = document["mediaOrigins"].getArray())
        {
            if (origins->size() > 10000) return {};
            for (const auto& origin : *origins)
            {
                const auto relative = origin["relative"].toString();
                if (!safeRelative(relative) || !origin["original"].isString()) return {};
                auto* mapping = new juce::DynamicObject(); mapping->setProperty("originalPath", origin["original"]);
                mapping->setProperty("newPath", project.getParentDirectory().getChildFile(relative).getFullPathName()); relinks.add(juce::var(mapping));
            }
        }
        PictureHashes hashes;
        mediaRoots(document, [&](juce::var& value, juce::DynamicObject* picture)
        {
            const auto path = value.toString();
            if (!safeRelative(path)) throw juce::String("Invalid collected media path");
            const auto file = project.getParentDirectory().getChildFile(path);
            if (!file.isAChildOf(project.getParentDirectory())) throw juce::String("Collected media escaped its project directory");
            if (picture != nullptr) checkPortablePicture(*picture, file, hashes, false);
            value = file.getFullPathName();
        });
        document.getDynamicObject()->removeProperty("mediaPathMode");
        document.getDynamicObject()->removeProperty("mediaOrigins");
        document.getDynamicObject()->setProperty("mediaRelinks", relinks);
        return juce::JSON::toString(document);
    }
    catch (const juce::String&) { return {}; }
}

juce::var ProjectMedia::collect(const juce::String& json, const juce::File& sourceProject, const juce::File& parent, const juce::String& name,
                               juce::int64 maximumMediaBytes, bool acknowledgeRecovery)
{
    juce::File staging;
    try
    {
        if (!parent.isDirectory()) return response(false, "Choose an existing destination folder");
        if (json.getNumBytesAsUTF8() > ProjectFileStore::maximumJsonDocumentBytes) return response(false, "Project document exceeds the supported size");
        auto document = juce::JSON::parse(resolveRelativePaths(json, sourceProject));
        std::map<juce::String, juce::String> priorOrigins;
        if (const auto* relinks = document["mediaRelinks"].getArray())
            for (const auto& relink : *relinks) priorOrigins[relink["newPath"].toString()] = relink["originalPath"].toString();
        std::map<juce::String, juce::File> sources;
        // Retain exact path spellings for edit fingerprints. Aliases may share
        // bytes but require distinct identities in a portable document.
        mediaRoots(document, [&](juce::var& value, juce::DynamicObject*) { sources.emplace(value.toString(), sourceFile(value.toString(), sourceProject)); });
        if (sources.size() > 10000) return response(false, "Collection supports at most 10,000 distinct media files");
        juce::int64 plannedBytes = 0;
        for (const auto& source : sources) {
            const auto bytes = source.second.getSize();
            if (bytes < 0 || bytes > maximumMediaBytes - plannedBytes) return response(false, "Collected media exceeds the queue's storage limit");
            plannedBytes += bytes;
        }
        juce::Array<juce::var> missing;
        for (const auto& source : sources) if (!source.second.existsAsFile()) missing.add(source.second.getFullPathName());
        if (!missing.isEmpty()) { auto result = response(false, "Relink missing media before collecting"); result.getDynamicObject()->setProperty("missing", missing); return result; }
        const auto stem = juce::File::createLegalFileName(name).trim().substring(0, 80);
        const auto finalDirectory = parent.getNonexistentChildFile(stem.isEmpty() ? "Collected Project" : stem + " Collected", {}, false);
        staging = parent.getChildFile(".openstudio-collect-" + juce::Uuid().toString());
        if (!staging.isAChildOf(parent) || !staging.getChildFile("media").createDirectory()) throw juce::String("Cannot create collection staging directory");
        std::map<juce::String, juce::String> replacements;
        juce::Array<juce::var> manifest;
        juce::Array<juce::var> origins;
        int index = 0;
        juce::int64 copiedBytes = 0;
        for (const auto& source : sources)
        {
            const auto filename = juce::File::createLegalFileName(source.second.getFileNameWithoutExtension()).substring(0, 180) + source.second.getFileExtension();
            const auto relative = "media/" + juce::String(++index).paddedLeft('0', 5) + "-" + filename;
            const auto target = staging.getChildFile(relative);
            const auto sizeBefore = source.second.getSize(); const auto timeBefore = source.second.getLastModificationTime();
            if (sizeBefore > maximumMediaBytes - copiedBytes || !source.second.copyFileTo(target) || target.getSize() != sizeBefore
                || source.second.getSize() != sizeBefore || source.second.getLastModificationTime() != timeBefore)
                throw juce::String("Media changed or could not be copied: ") + source.second.getFullPathName();
            // Linked picture metadata uses size/mtime identity. Preserve it on
            // systems whose copy operation does not retain modification times.
            if (!target.setLastModificationTime(timeBefore) || target.getLastModificationTime() != timeBefore)
                throw juce::String("Could not preserve collected media identity: ") + source.second.getFullPathName();
            copiedBytes += sizeBefore;
            replacements[source.first] = relative;
            const auto prior = priorOrigins.find(source.first);
            auto* origin = new juce::DynamicObject(); origin->setProperty("relative", relative); origin->setProperty("original", prior == priorOrigins.end() ? source.first : prior->second); origins.add(juce::var(origin));
            auto* item = new juce::DynamicObject(); item->setProperty("source", source.second.getFullPathName()); item->setProperty("file", relative); item->setProperty("bytes", sizeBefore); manifest.add(juce::var(item));
        }
        PictureHashes hashes;
        mediaRoots(document, [&](juce::var& value, juce::DynamicObject* picture)
        {
            value = replacements.at(value.toString());
            if (picture != nullptr) checkPortablePicture(*picture, staging.getChildFile(value.toString()), hashes, true);
        });
        document.getDynamicObject()->setProperty("mediaPathMode", "project-relative-v1");
        document.getDynamicObject()->setProperty("mediaOrigins", origins);
        document.getDynamicObject()->removeProperty("mediaRelinks");
        document.getDynamicObject()->setProperty("projectName", name.isNotEmpty() ? name : "Collected Project");
        // Staging is not a published project. A failed report write or directory
        // publication must leave all work-recovery reminders intact.
        if (!ProjectFileStore::saveJsonDocument(staging.getChildFile("session.osproj"), juce::JSON::toString(document))) throw juce::String("Could not write collected project");
        auto* report = new juce::DynamicObject(); const juce::var reportValue(report); report->setProperty("version", 1); report->setProperty("media", manifest);
        report->setProperty("pluginAssets", document["namAssets"]);
        report->setProperty("limitations", "Plugin binaries, opaque plugin-owned resources and NAM/IR assets are not collected. Install/relink them separately.");
        if (!ProjectFileStore::saveJsonDocument(staging.getChildFile("collection-report.json"), juce::JSON::toString(reportValue))) throw juce::String("Could not write collection report");
        if (finalDirectory.exists() || !staging.moveFileTo(finalDirectory)) throw juce::String("Could not publish collected project; choose another destination");
        if (acknowledgeRecovery) RecoveryJournal::acknowledgeSavedProject(document);
        auto result = response(true); result.getDynamicObject()->setProperty("projectPath", finalDirectory.getChildFile("session.osproj").getFullPathName());
        result.getDynamicObject()->setProperty("copied", index); result.getDynamicObject()->setProperty("limitations", report->getProperty("limitations"));
        return result;
    }
    catch (const juce::String& error)
    {
        // Only this operation's UUID staging child is removed, never a source or existing destination.
        if (staging != juce::File() && staging.isAChildOf(parent) && staging.getFileName().startsWith(".openstudio-collect-")) staging.deleteRecursively();
        return response(false, error);
    }
}

juce::var ProjectMedia::findCandidates(const juce::File& directory, const juce::StringArray& names)
{
    if (!directory.isDirectory() || names.size() > 10000) return response(false, "Invalid search directory or too many names");
    std::map<juce::String, juce::Array<juce::var>> matches;
    for (const auto& name : names) matches.emplace(name.toLowerCase(), juce::Array<juce::var>());
    int scanned = 0; bool truncated = false;
    for (const auto& entry : juce::RangedDirectoryIterator(directory, true, "*", juce::File::findFiles, juce::File::FollowSymlinks::no))
    {
        if (++scanned > 100000) { truncated = true; break; }
        auto found = matches.find(entry.getFile().getFileName().toLowerCase());
        if (found != matches.end()) { if (found->second.size() < 128) found->second.add(entry.getFile().getFullPathName()); else truncated = true; }
    }
    auto result = response(true); auto* values = new juce::DynamicObject();
    for (const auto& match : matches) values->setProperty(match.first, match.second);
    result.getDynamicObject()->setProperty("matches", juce::var(values)); result.getDynamicObject()->setProperty("truncated", truncated); return result;
}

juce::var ProjectMedia::unusedFiles(const juce::File& directory, const juce::StringArray& references)
{
    auto* result = new juce::DynamicObject(); const juce::var value(result);
    juce::Array<juce::var> files; juce::int64 total = 0; std::set<juce::String> protectedPaths;
    for (const auto& path : references) { protectedPaths.insert(key(juce::File(path))); protectedPaths.insert(key(juce::File(path + ".ospeaks"))); }
    int scanned = 0;
    if (!directory.isDirectory()) result->setProperty("error", "Project directory is unavailable");
    else for (const auto& entry : juce::RangedDirectoryIterator(directory, true, "*", juce::File::findFiles, juce::File::FollowSymlinks::no))
    {
        if (++scanned > 100000) { result->setProperty("error", "Directory scan exceeded 100,000 files; no deletion is available"); files.clear(); total = 0; break; }
        const auto file = entry.getFile();
        if (!file.isAChildOf(directory) || file.isSymbolicLink() || !file.hasFileExtension("wav;aif;aiff;flac;ogg;mp3;m4a;ospeaks") || protectedPaths.count(key(file))) continue;
        auto* item = new juce::DynamicObject(); item->setProperty("path", file.getFullPathName()); item->setProperty("size", file.getSize()); files.add(juce::var(item)); total += file.getSize();
    }
    result->setProperty("orphanedFiles", files); result->setProperty("totalSize", total); return value;
}

bool ProjectMedia::archiveMatches(const juce::File& archiveFile, const juce::File& root)
{
    // JUCE's ZIP builder can return true even if a write failed. Reopen the
    // closed file, check every name and compare decompressed data to staging.
    if (archiveFile.getSize() <= 0 || archiveFile.getSize() >= std::numeric_limits<juce::uint32>::max()) return false;
    std::map<juce::String, juce::File> remaining;
    for (const auto& entry : juce::RangedDirectoryIterator(root, true, "*", juce::File::findFiles))
        remaining.emplace(entry.getFile().getRelativePathFrom(root).replaceCharacter('\\', '/'), entry.getFile());
    juce::ZipFile zip(archiveFile);
    if (remaining.empty() || zip.getNumEntries() != static_cast<int>(remaining.size())) return false;
    for (int i = 0; i < zip.getNumEntries(); ++i)
    {
        const auto* entry = zip.getEntry(i);
        if (entry == nullptr || entry->isSymbolicLink) return false;
        const auto found = remaining.find(entry->filename);
        if (found == remaining.end() || entry->uncompressedSize != found->second.getSize()) return false;
        std::unique_ptr<juce::InputStream> input(zip.createStreamForEntry(i));
        juce::FileInputStream original(found->second);
        if (!input || !original.openedOk() || juce::SHA256(*input) != juce::SHA256(original)
            || input->getPosition() != entry->uncompressedSize || original.getPosition() != entry->uncompressedSize
            || original.getStatus().failed()) return false;
        remaining.erase(found);
    }
    return remaining.empty();
}

bool ProjectMedia::archive(const juce::File& project, const juce::File& output)
{
    if (!project.existsAsFile() || project.getSize() > static_cast<juce::int64>(ProjectFileStore::maximumJsonDocumentBytes) || output.exists() || output == project) return false;
    const auto workspace = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("openstudio-archive-" + juce::Uuid().toString());
    if (!workspace.createDirectory()) return false;
    const juce::ScopeGuard cleanup{[&workspace] { workspace.deleteRecursively(); }};
    // This is temporary staging, never a durable savepoint for recovery.
    const auto result = collect(project.loadFileAsString(), project, workspace, project.getFileNameWithoutExtension(),
                                std::numeric_limits<juce::int64>::max(), false);
    if (!static_cast<bool>(result["success"])) return false;
    const auto root = juce::File(result["projectPath"].toString()).getParentDirectory();
    juce::ZipFile::Builder builder;
    for (const auto& entry : juce::RangedDirectoryIterator(root, true, "*", juce::File::findFiles))
    {
        const auto& file = entry.getFile();
        if (file.getSize() >= std::numeric_limits<juce::uint32>::max()) return false; // No ZIP64 in JUCE.
        builder.addFile(file, 6, file.getRelativePathFrom(root).replaceCharacter('\\', '/'));
    }
    juce::TemporaryFile temporary(output);
    {
        auto stream = temporary.getFile().createOutputStream();
        if (!stream || !builder.writeToStream(*stream, nullptr)) return false;
        stream->flush();
        if (stream->getStatus().failed()) return false;
    }
    return archiveMatches(temporary.getFile(), root) && !output.exists() && temporary.overwriteTargetFileWithTemporary();
}

bool ProjectMedia::unarchive(const juce::File& file, const juce::File& destination)
{
    if (!file.existsAsFile() || destination.exists()) return false;
    juce::ZipFile zip(file); std::set<juce::String> names; juce::int64 bytes = 0;
    if (zip.getNumEntries() == 0 || zip.getNumEntries() > 10002) return false;
    for (int index = 0; index < zip.getNumEntries(); ++index)
    {
        const auto* entry = zip.getEntry(index);
        if (entry == nullptr || entry->isSymbolicLink || !safeRelative(entry->filename) || entry->uncompressedSize < 0
            || !names.insert(entry->filename.replaceCharacter('\\', '/').toLowerCase()).second) return false;
        if (entry->filename.contains("//") || entry->filename.contains("\\\\")) return false;
        if (entry->uncompressedSize > 256LL * 1024 * 1024 * 1024 - bytes) return false;
        bytes += entry->uncompressedSize;
    }
    if (!destination.createDirectory()) return false;
    const auto result = zip.uncompressTo(destination);
    bool complete = result.wasOk();
    // A failed write may not propagate out of JUCE's ZIP extractor either.
    for (int i = 0; complete && i < zip.getNumEntries(); ++i)
    {
        const auto& entry = *zip.getEntry(i);
        const auto extracted = destination.getChildFile(entry.filename.replaceCharacter('\\', '/'));
        complete = extracted.existsAsFile() && extracted.getSize() == entry.uncompressedSize;
    }
    if (!complete) destination.deleteRecursively();
    return complete;
}
