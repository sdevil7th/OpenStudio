#include "ProjectFileStore.h"
#include "JsonEnvelope.h"
#include "ProductionDataRoot.h"
#include "RecoveryJournal.h"
#include <json.hpp>
#include <cstdio>
#include <filesystem>
#include <mutex>
#include <set>
#if JUCE_WINDOWS
 #include <windows.h>
#elif JUCE_LINUX
 #include <sys/syscall.h>
 #include <fcntl.h>
 #include <unistd.h>
#elif JUCE_MAC
 #include <stdio.h>
 #include <unistd.h>
#endif

namespace
{
std::mutex publicationMutex; // Never acquired by an audio callback.
constexpr juce::int64 maximumProjectBytes = 256 * 1024 * 1024;
std::mutex recoveryMutex;
std::set<juce::String> liveSessions;

bool validRecoveryId(const juce::String& id)
{
    return id.length() == 32 && id.containsOnly("0123456789abcdef");
}

juce::var parseProjectDocument(const juce::String& json)
{
    if (!hasBoundedJsonEnvelope(json, static_cast<size_t>(maximumProjectBytes))) return {};
    const auto* utf8 = json.toRawUTF8();
    if (!nlohmann::json::accept(utf8, utf8 + json.getNumBytesAsUTF8())) return {};
    const auto data = juce::JSON::parse(json);
    return data.isObject() && data.getProperty("tracks", {}).isArray() ? data : juce::var();
}

bool publishNewVersion(const juce::File& temporary, const juce::File& target)
{
    // A file picker or an earlier existence check cannot reserve a version name.
   #if JUCE_WINDOWS
    return MoveFileW(temporary.getFullPathName().toWideCharPointer(), target.getFullPathName().toWideCharPointer()) != 0;
   #elif JUCE_LINUX
    return syscall(SYS_renameat2, AT_FDCWD, temporary.getFullPathName().toRawUTF8(),
                   AT_FDCWD, target.getFullPathName().toRawUTF8(), 1u /* RENAME_NOREPLACE */) == 0;
   #elif JUCE_MAC
    return renamex_np(temporary.getFullPathName().toRawUTF8(), target.getFullPathName().toRawUTF8(), RENAME_EXCL) == 0;
   #else
    juce::ignoreUnused(temporary, target);
    return false;
   #endif
}

juce::Result checkedReplaceBytes(const juce::File& target, const void* bytes, size_t size,
                                const ProjectFileStore::SaveOptions& options = {})
{
    juce::TemporaryFile temporary(target, juce::TemporaryFile::useHiddenFile);
    auto stream = temporary.getFile().createOutputStream();
    if (!stream) return juce::Result::fail("Cannot create temporary document file.");
    // File::replaceWithText ignores appendText's return value in our JUCE pin.
    // Check the write AND flush before publishing, especially on a full disk.
    const bool written = stream->write(bytes, size);
    stream->flush();
    const auto status = stream->getStatus();
    stream.reset();
    if (!written || status.failed()
        || temporary.getFile().getSize() != static_cast<juce::int64>(size))
        return juce::Result::fail("Document write/flush failed; the previous file was retained.");
    if (ProjectFileStore::findPathConflict(target.getFullPathName(), options.otherPaths) != -1)
        return juce::Result::fail("Cannot confirm exclusive project tab ownership.");
    if (options.createOnly)
        return publishNewVersion(temporary.getFile(), target) ? juce::Result::ok()
            : juce::Result::fail("Cannot create this version without overwriting an existing file.");
   #if JUCE_WINDOWS
    const bool published = temporary.overwriteTargetFileWithTemporary();
   #else
    // JUCE's POSIX move/replace falls back to copying after rename fails.
    // Copying can truncate the destination before ultimately returning false.
    // A same-directory rename must either publish atomically or leave it alone.
    const bool published = ProjectFileStore::detail::renameTemporaryFile(temporary.getFile(), target);
   #endif
    if (!published)
        return juce::Result::fail("Document replacement failed; the previous file was retained.");
    return juce::Result::ok();
}

juce::Result checkedReplace(const juce::File& target, const juce::String& text)
{
    return checkedReplaceBytes(target, text.toRawUTF8(), text.getNumBytesAsUTF8());
}

juce::File nextRecovery(const juce::File& target, int maxVersions)
{
    const auto files = ProjectFileStore::recoveryFiles(target, maxVersions);
    auto oldest = files.getFirst();
    for (const auto& file : files)
    {
        if (!file.exists()) return file;
        if (file.getLastModificationTime() < oldest.getLastModificationTime()) oldest = file;
    }
    return oldest;
}
}

namespace ProjectFileStore
{
int findPathConflict(const juce::String& path, const juce::StringArray& otherPaths)
{
    namespace fs = std::filesystem;
    if (path.isEmpty() || otherPaths.isEmpty()) return -1;
    const auto target = fs::u8path(path.toRawUTF8());
    if (!target.is_absolute()) return -1;
    std::error_code error;
    // Resolve directory aliases even for a missing leaf (Save As, relocated
    // projects). Use file identity as well, including hard links and native
    // case folding. Never guess case sensitivity from the operating system.
    const auto resolved = fs::weakly_canonical(target, error);
    if (error) return -2;
    const bool exists = fs::exists(target, error);
    if (error) return -2;
    for (int i = 0; i < otherPaths.size(); ++i)
    {
        const auto other = fs::u8path(otherPaths[i].toRawUTF8());
        if (!other.is_absolute()) continue;
        const auto candidate = fs::weakly_canonical(other, error);
        if (error) return -2;
        if (candidate == resolved) return i;
        if (exists && fs::exists(other, error) && fs::equivalent(target, other, error)) return i;
        if (error) return -2;
       #if JUCE_MAC
        // A missing leaf has no file ID. Ask the volume, since APFS can be
        // either case-sensitive or case-insensitive on the very same Mac.
        if (!exists && candidate.parent_path() == resolved.parent_path()
            && juce::String::fromUTF8(candidate.filename().c_str()).equalsIgnoreCase(
                juce::String::fromUTF8(resolved.filename().c_str()))
            && ::pathconf(resolved.parent_path().c_str(), _PC_CASE_SENSITIVE) == 0)
            return i;
       #endif
    }
    return -1;
}

#if !JUCE_WINDOWS
bool detail::renameTemporaryFile(const juce::File& temporary, const juce::File& target)
{
    if (temporary == target || temporary.getParentDirectory() != target.getParentDirectory()
        || !temporary.existsAsFile() || target.isDirectory()) return false;
    return ::rename(temporary.getFullPathName().toRawUTF8(), target.getFullPathName().toRawUTF8()) == 0;
}
#endif

juce::Result saveJsonDocument(const juce::File& target, const juce::String& json)
{
    if (!hasBoundedJsonEnvelope(json, maximumJsonDocumentBytes))
        return juce::Result::fail("JSON document exceeds supported size or nesting, or is incomplete.");
    const auto first = json.getCharPointer().findEndOfWhitespace();
    const auto* utf8 = json.toRawUTF8();
    // JUCE's JSON parser accepts trailing text and non-JSON string syntax.
    // Validate the entire document without constructing another large DOM.
    if ((*first != '{' && *first != '[')
        || !nlohmann::json::accept(utf8, utf8 + json.getNumBytesAsUTF8()))
        return juce::Result::fail("Invalid JSON document; no file was replaced.");
    const std::lock_guard<std::mutex> guard(publicationMutex);
    if (!target.getParentDirectory().isDirectory() || target.isDirectory())
        return juce::Result::fail("JSON destination is not a writable file location.");
    return checkedReplace(target, json);
}

juce::File RecoverySession::defaultRoot()
{
    return OpenStudioProductionData::directory("Recovery");
}

RecoverySession::RecoverySession(const juce::File& rootDirectory)
    : root(rootDirectory), sessionLock("OpenStudio-Recovery-" + sessionId)
{
    lockHeld = sessionLock.enter(0);
    const std::lock_guard<std::mutex> guard(recoveryMutex);
    if (lockHeld) liveSessions.insert(sessionId);
}

RecoverySession::~RecoverySession()
{
    const std::lock_guard<std::mutex> guard(recoveryMutex);
    liveSessions.erase(sessionId);
    if (lockHeld) sessionLock.exit();
}

juce::Result RecoverySession::write(const juce::String& documentId, const juce::String& sourcePath,
                                   const juce::String& json, int maxVersions)
{
    if (!lockHeld || !validRecoveryId(documentId)) return juce::Result::fail("Invalid recovery session identity.");
    if (!hasBoundedJsonEnvelope(json, static_cast<size_t>(maximumProjectBytes)))
        return juce::Result::fail("Recovery document exceeds the size limit.");
    auto document = parseProjectDocument(json);
    if (!document.isObject())
        return juce::Result::fail("Invalid recovery document.");
    auto metadata = std::make_unique<juce::DynamicObject>();
    metadata->setProperty("sourcePath", sourcePath);
    metadata->setProperty("savedAt", juce::Time::currentTimeMillis());
    document.getDynamicObject()->setProperty("_openStudioRecovery", juce::var(metadata.release()));
    const auto directory = root.getChildFile(sessionId).getChildFile(documentId);
    const auto made = directory.createDirectory();
    if (made.failed()) return made;
    const auto result = save(directory.getChildFile("snapshot.osproj"), juce::JSON::toString(document), true, maxVersions);
    if (result.wasOk()) {
        // A later edit after an explicit Save starts a fresh pending recovery.
        const auto marker = directory.getChildFile("dismissed");
        if (marker.exists() && !marker.deleteFile())
            return juce::Result::fail("Recovery written but its pending marker could not be updated.");
    }
    return result;
}

juce::var RecoverySession::discover() const
{
    juce::Array<juce::var> candidates;
    if (root.isSymbolicLink()) return candidates;
    for (const auto& session : root.findChildFiles(juce::File::findDirectories, false))
    {
        const auto id = session.getFileName();
        if (!validRecoveryId(id) || session.isSymbolicLink() || session.getChildFile("clean").exists()) continue;
        {
            const std::lock_guard<std::mutex> guard(recoveryMutex);
            if (liveSessions.count(id) != 0) continue;
        }
        juce::InterProcessLock probe("OpenStudio-Recovery-" + id);
        if (!probe.enter(0)) continue;
        for (const auto& document : session.findChildFiles(juce::File::findDirectories, false))
        {
            if (!validRecoveryId(document.getFileName()) || document.isSymbolicLink() || document.getChildFile("dismissed").exists()) continue;
            juce::File latest;
            juce::var latestData;
            for (const auto& file : recoveryFiles(document.getChildFile("snapshot.osproj"), 20))
            {
                if (!file.existsAsFile() || file.isSymbolicLink() || file.getSize() > maximumProjectBytes) continue;
                const auto json = file.loadFileAsString();
                const auto data = parseProjectDocument(json);
                if (!data.isObject() || !data.getProperty("tracks", {}).isArray()
                    || !data.getProperty("_openStudioRecovery", {}).isObject()) continue;
                if (latest == juce::File() || file.getLastModificationTime() >= latest.getLastModificationTime())
                { latest = file; latestData = data; }
            }
            if (latest == juce::File()) continue;
            const auto meta = latestData.getProperty("_openStudioRecovery", {});
            auto item = std::make_unique<juce::DynamicObject>();
            item->setProperty("id", id + "/" + document.getFileName());
            item->setProperty("path", latest.getFullPathName());
            item->setProperty("projectName", latestData.getProperty("projectName", "Untitled Project"));
            item->setProperty("sourcePath", meta.getProperty("sourcePath", ""));
            item->setProperty("savedAt", meta.getProperty("savedAt", juce::int64(0)));
            candidates.add(juce::var(item.release()));
        }
        probe.exit();
    }
    return candidates;
}

juce::Result RecoverySession::dismiss(const juce::String& candidateId)
{
    const auto parts = juce::StringArray::fromTokens(candidateId, "/", "");
    if (parts.size() != 2 || !validRecoveryId(parts[0]) || !validRecoveryId(parts[1]))
        return juce::Result::fail("Invalid recovery candidate.");
    if (parts[0] != sessionId) {
        // Only previously discovered, inactive candidates may be dismissed.
        bool found = false;
        const auto entries = discover();
        if (const auto* list = entries.getArray())
            for (const auto& entry : *list) found = found || entry.getProperty("id", "").toString() == candidateId;
        if (!found) return juce::Result::fail("Recovery is unavailable or belongs to a live session.");
    }
    const auto directory = root.getChildFile(parts[0]).getChildFile(parts[1]);
    if (!directory.isDirectory()) return juce::Result::ok();
    const std::lock_guard<std::mutex> guard(publicationMutex);
    return checkedReplace(directory.getChildFile("dismissed"), "Acknowledged; snapshot files retained.\n");
}

juce::Result RecoverySession::retireDocument(const juce::String& documentId)
{
    return dismiss(sessionId + "/" + documentId);
}

juce::Result RecoverySession::markClean()
{
    const auto directory = root.getChildFile(sessionId);
    if (!directory.isDirectory()) return juce::Result::ok();
    const std::lock_guard<std::mutex> guard(publicationMutex);
    return checkedReplace(directory.getChildFile("clean"), "Normal shutdown; snapshot files retained.\n");
}

juce::Array<juce::File> recoveryFiles(const juce::File& target, int maxVersions)
{
    juce::Array<juce::File> files;
    for (int index = 1; index <= juce::jlimit(1, 20, maxVersions); ++index)
        files.add(target.getSiblingFile(target.getFileName() + ".recovery-" + juce::String(index) + ".osproj"));
    return files;
}

juce::Result save(const juce::File& target, const juce::String& json, bool recoveryOnly, int maxVersions,
                  const juce::File& workRecoveryRoot, const SaveOptions& options)
{
    const std::lock_guard<std::mutex> guard(publicationMutex);
    if (!hasBoundedJsonEnvelope(json, static_cast<size_t>(maximumProjectBytes)))
        return juce::Result::fail("Project exceeds the safe file-size limit.");
    const auto document = parseProjectDocument(json);
    if (!document.isObject())
        return juce::Result::fail("Invalid project document; no file was replaced.");
    if (!target.getParentDirectory().isDirectory() || target.isDirectory())
        return juce::Result::fail("Project destination is not a writable file location.");
    if (recoveryOnly) return checkedReplace(nextRecovery(target, maxVersions), json);
    if (findPathConflict(target.getFullPathName(), options.otherPaths) != -1)
        return juce::Result::fail("Cannot confirm exclusive project tab ownership.");
    if (target.existsAsFile())
    {
        if (options.createOnly) return juce::Result::fail("This project version already exists.");
        if (target.getSize() > maximumProjectBytes)
            return juce::Result::fail("Existing project exceeds the safe backup-size limit.");
        juce::MemoryBlock previous;
        if (!target.loadFileAsData(previous))
            return juce::Result::fail("Cannot read the existing project for recovery.");
        const auto backup = checkedReplaceBytes(nextRecovery(target, maxVersions), previous.getData(), previous.getSize(), options);
        if (backup.failed()) return backup;
    }
    const auto result = checkedReplaceBytes(target, json.toRawUTF8(), json.getNumBytesAsUTF8(), options);
    if (result.wasOk())
        RecoveryJournal::acknowledgeSavedProject(document, workRecoveryRoot == juce::File()
            ? RecoveryJournal::defaultRoot() : workRecoveryRoot);
    return result;
}
}
