#pragma once
#include <JuceHeader.h>
#include "ProjectFileStore.h"
#include "JsonEnvelope.h"
#include <json.hpp>
#include <map>
#include <set>

// Application-local discovery only. No decoder, audio-engine or message-thread
// work enters this owner. Requests run on mediaOperations; scans have one worker.
class UserLibraryCatalog
{
public:
    static constexpr int maximumEntries = 10000, maximumVisited = 50000;
    explicit UserLibraryCatalog(juce::File file, std::function<void()> publicationGate = {})
        : catalogFile(std::move(file)), beforePublication(std::move(publicationGate)) {}
    ~UserLibraryCatalog() { cancel(); scanPool.removeAllJobs(true, -1); }
    static std::shared_ptr<UserLibraryCatalog> shared()
    {
        static std::weak_ptr<UserLibraryCatalog> owner;
        static juce::CriticalSection ownerLock;
        const juce::ScopedLock guard(ownerLock);
        auto result = owner.lock();
        if (!result)
        {
            auto path = juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_LIBRARY_CATALOG_PATH", {});
            auto file = juce::File::isAbsolutePath(path) ? juce::File(path)
                : juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory).getChildFile("OpenStudio/user-library-v1.json");
            result = std::make_shared<UserLibraryCatalog>(file); owner = result;
        }
        return result;
    }
    void cancel() { ++generation; }
    juce::int64 currentGeneration() const { return generation.load(); }
    juce::var request(const juce::var& input, juce::int64 queuedGeneration = -1)
    {
        const juce::ScopedLock guard(lock);
        if (!load()) return failure(loadError);
        const auto action = input["action"].toString();
        if (action == "query") return query(input);
        if (action == "scan")
        {
            if (queuedGeneration >= 0 && queuedGeneration != generation.load()) return failure("The queued scan was cancelled.");
            if (active()) return failure("A scan is already running.");
            const auto ticket = ++generation; runningTicket = ticket;
            scanMessage = juce::String::fromUTF8("Scanning chosen folders…");
            const auto selectedRoots = roots;
            scanPool.addJob([this, ticket, selectedRoots] { scan(ticket, selectedRoots); });
            return query(input);
        }
        if (active()) return failure("Cancel the scan before changing library folders or tags.");
        auto nextRoots = roots; auto nextEntries = entries;
        const auto path = input["path"].toString();
        if (!safePath(path)) return failure("Choose an absolute local path.");
        const auto key = pathKey(juce::File(path).getFullPathName());
        if (action == "addRoot")
        {
            const juce::File folder(path);
            if (!folder.isDirectory() || folder.isSymbolicLink()) return failure("Choose an existing local folder, without a symbolic link.");
            if (std::none_of(roots.begin(), roots.end(), [&](const auto& root) { return pathKey(root) == key; }))
            { if (roots.size() >= 16) return failure("Choose up to 16 library folders."); nextRoots.push_back(folder.getFullPathName()); }
        }
        else if (action == "removeRoot")
        {
            nextRoots.erase(std::remove_if(nextRoots.begin(), nextRoots.end(), [&](const auto& root) { return pathKey(root) == key; }), nextRoots.end());
            for (auto i = nextEntries.begin(); i != nextEntries.end();)
                if (!inRoots(i->second.path, nextRoots)) i = nextEntries.erase(i); else ++i;
        }
        else if (action == "annotate")
        {
            auto found = nextEntries.find(key);
            if (found == nextEntries.end() || !input["favorite"].isBool() || !validTags(input["tags"]))
                return failure(juce::String::fromUTF8("Choose an indexed file and up to eight tags of 1–32 characters."));
            found->second.favorite = static_cast<bool>(input["favorite"]); found->second.tags.clear();
            for (const auto& tag : *input["tags"].getArray())
                if (!found->second.tags.contains(tag.toString().trim(), true)) found->second.tags.add(tag.toString().trim());
        }
        else return failure("Unknown library action.");
        const auto result = save(nextRoots, nextEntries);
        if (result.failed()) return failure("The library could not be saved: " + result.getErrorMessage());
        roots = std::move(nextRoots); entries = std::move(nextEntries); return query(input);
    }
private:
    struct Entry { juce::String path; juce::int64 size = 0, modified = 0; bool favorite = false; juce::StringArray tags; };
    using Entries = std::map<juce::String, Entry>;
    juce::File catalogFile;
    juce::CriticalSection lock;
    std::vector<juce::String> roots;
    Entries entries;
    bool loaded = false;
    juce::String loadError, scanMessage, persistedDigest;
    std::function<void()> beforePublication; // Optional deterministic regression latch, never a bridge input.
    std::atomic<juce::int64> generation { 0 };
    juce::int64 runningTicket = -1;
    juce::ThreadPool scanPool { 1, juce::Thread::osDefaultStackSize, juce::Thread::Priority::low };
    bool active() const { return runningTicket == generation.load(); }
    static juce::String pathKey(const juce::String& path)
    {
       #if JUCE_WINDOWS
        return path.replaceCharacter('\\', '/').toLowerCase();
       #else
        return path;
       #endif
    }
    static bool safePath(const juce::String& path)
    { return path.isNotEmpty() && path.length() <= 4096 && juce::File::isAbsolutePath(path) && !path.startsWith("\\\\") && !path.startsWith("//"); }
    static bool inRoots(const juce::String& path, const std::vector<juce::String>& selected)
    { const juce::File file(path); return std::any_of(selected.begin(), selected.end(), [&](const auto& root) { return file.isAChildOf(juce::File(root)); }); }
    static bool validTags(const juce::var& tags)
    {
        if (!tags.isArray() || tags.size() > 8) return false;
        for (const auto& tag : *tags.getArray()) if (!tag.isString() || tag.toString().trim().isEmpty() || tag.toString().length() > 32 || tag.toString().containsAnyOf("\r\n\t")) return false;
        return true;
    }
    static juce::var failure(const juce::String& error)
    { auto* object = new juce::DynamicObject(); object->setProperty("success", false); object->setProperty("error", error); return juce::var(object); }
    static juce::var encode(const Entry& entry)
    {
        auto* object = new juce::DynamicObject(); object->setProperty("path", entry.path);
        object->setProperty("size", entry.size); object->setProperty("modified", entry.modified);
        object->setProperty("favorite", entry.favorite); juce::Array<juce::var> tags;
        for (const auto& tag : entry.tags) tags.add(tag); object->setProperty("tags", tags); return juce::var(object);
    }
    juce::Result save(const std::vector<juce::String>& selected, const Entries& values)
    {
        // Separate app processes must not overwrite edits made since this owner
        // loaded its snapshot. Acquire/release on this same worker thread.
        juce::InterProcessLock writer("OpenStudioLibrary-" + juce::String(pathKey(catalogFile.getFullPathName()).hashCode64()));
        if (!writer.enter(0)) return juce::Result::fail("Another process is saving the library. Try again.");
        struct Unlock { juce::InterProcessLock& writer; ~Unlock() { writer.exit(); } } unlock { writer };
        if (catalogFile.exists())
        {
            juce::FileInputStream current(catalogFile);
            if (!current.openedOk() || catalogFile.getSize() > 16 * 1024 * 1024
                || juce::SHA256(current, 16 * 1024 * 1024 + 1).toHexString() != persistedDigest)
                return juce::Result::fail("The catalog was changed outside this app. Reopen OpenStudio to reload it.");
        }
        else if (persistedDigest.isNotEmpty()) return juce::Result::fail("The saved catalog was removed outside this app. Reopen OpenStudio.");
        auto* object = new juce::DynamicObject(); juce::var document(object);
        object->setProperty("format", "openstudio-user-library"); object->setProperty("version", 1);
        juce::Array<juce::var> rootValues, items;
        for (const auto& root : selected) rootValues.add(root);
        for (const auto& pair : values) items.add(encode(pair.second));
        object->setProperty("roots", rootValues); object->setProperty("entries", items);
        const auto json = juce::JSON::toString(document);
        if (json.getNumBytesAsUTF8() > 16 * 1024 * 1024) return juce::Result::fail("Catalog exceeds 16 MiB.");
        const auto directory = catalogFile.getParentDirectory().createDirectory();
        if (directory.failed()) return directory;
        const auto result = ProjectFileStore::saveJsonDocument(catalogFile, json);
        if (result.wasOk()) persistedDigest = juce::SHA256(json.toRawUTF8(), json.getNumBytesAsUTF8()).toHexString();
        return result;
    }
    bool load()
    {
        if (loaded) return loadError.isEmpty(); loaded = true;
        if (!catalogFile.exists()) return true;
        juce::FileInputStream stream(catalogFile); juce::MemoryBlock bytes;
        if (stream.openedOk()) stream.readIntoMemoryBlock(bytes, 16 * 1024 * 1024 + 1);
        juce::var data;
        const bool validText = bytes.getSize() > 0 && bytes.getSize() <= 16 * 1024 * 1024
            && juce::CharPointer_UTF8::isValidString(static_cast<const char*>(bytes.getData()), static_cast<int>(bytes.getSize()));
        const auto json = validText ? juce::String::fromUTF8(static_cast<const char*>(bytes.getData()), static_cast<int>(bytes.getSize())) : juce::String();
        if (!stream.openedOk() || !stream.getStatus().wasOk() || bytes.getSize() == 0 || bytes.getSize() > 16 * 1024 * 1024
            || !validText
            || !hasBoundedJsonEnvelope(json, 16 * 1024 * 1024)
            || !nlohmann::json::accept(static_cast<const char*>(bytes.getData()), static_cast<const char*>(bytes.getData()) + bytes.getSize())
            || juce::JSON::parse(json, data).failed()
            || data["format"].toString() != "openstudio-user-library" || !data["version"].isInt() || static_cast<int>(data["version"]) != 1
            || !data["roots"].isArray() || data["roots"].size() > 16 || !data["entries"].isArray() || data["entries"].size() > maximumEntries)
        { loadError = "The saved library is unreadable or uses an unsupported version. It has been preserved; move it aside to create a new index."; return false; }
        std::vector<juce::String> selected; Entries values;
        for (const auto& root : *data["roots"].getArray())
        { if (!root.isString() || !safePath(root.toString())) { loadError = "The saved library contains invalid folders; it has been preserved."; return false; } selected.push_back(root.toString()); }
        for (const auto& item : *data["entries"].getArray())
        {
            const auto path = item["path"].toString();
            if (!safePath(path) || !inRoots(path, selected) || !item["favorite"].isBool() || !validTags(item["tags"])
                || !(item["size"].isInt64() || item["size"].isInt()) || !(item["modified"].isInt64() || item["modified"].isInt())
                || static_cast<juce::int64>(item["size"]) < 0 || static_cast<juce::int64>(item["modified"]) < 0)
            { loadError = "The saved library contains invalid entries; it has been preserved."; return false; }
            Entry entry { path, static_cast<juce::int64>(item["size"]), static_cast<juce::int64>(item["modified"]), static_cast<bool>(item["favorite"]), {} };
            for (const auto& tag : *item["tags"].getArray()) entry.tags.add(tag.toString()); values[pathKey(path)] = std::move(entry);
        }
        persistedDigest = juce::SHA256(bytes).toHexString();
        roots = std::move(selected); entries = std::move(values); return true;
    }
    juce::var query(const juce::var& input)
    {
        auto* result = new juce::DynamicObject(); juce::var response(result);
        result->setProperty("success", true); result->setProperty("scanning", active());
        result->setProperty("scanMessage", !active() && runningTicket >= 0 ? "Scan cancelled; previous index retained." : scanMessage);
        juce::Array<juce::var> rootValues, items;
        for (const auto& root : roots) { auto* value = new juce::DynamicObject(); value->setProperty("path", root); value->setProperty("available", juce::File(root).isDirectory()); rootValues.add(juce::var(value)); }
        const auto words = juce::StringArray::fromTokens(input["query"].toString().substring(0, 256).toLowerCase(), " \t", {});
        const auto offset = juce::jlimit(0, maximumEntries, static_cast<int>(input["offset"])); int total = 0;
        for (const auto& pair : entries)
        {
            const auto& entry = pair.second;
            if (input["path"].isString() && pathKey(input["path"].toString()) != pair.first) continue;
            if (static_cast<bool>(input["favoritesOnly"]) && !entry.favorite) continue;
            const auto text = (entry.path + " " + entry.tags.joinIntoString(" ")).toLowerCase();
            if (!std::all_of(words.begin(), words.end(), [&](const auto& word) { return text.contains(word); })) continue;
            if (total++ < offset || items.size() >= 100) continue;
            auto value = encode(entry); auto* object = value.getDynamicObject(); const juce::File file(entry.path);
            object->setProperty("name", file.getFileName());
            object->setProperty("status", !file.existsAsFile() ? "missing" : file.getSize() != entry.size || file.getLastModificationTime().toMilliseconds() != entry.modified ? "changed" : "ready");
            items.add(value);
        }
        result->setProperty("roots", rootValues); result->setProperty("entries", items);
        result->setProperty("total", total); result->setProperty("indexedCount", static_cast<int>(entries.size())); result->setProperty("offset", offset);
        return response;
    }
    void scan(juce::int64 ticket, const std::vector<juce::String>& selected)
    {
        Entries found; std::set<juce::String> visitedDirs; int visited = 0; bool bounded = false;
        std::vector<std::pair<juce::File, int>> pending;
        for (const auto& root : selected) pending.emplace_back(juce::File(root), 0);
        while (!pending.empty() && !bounded)
        {
            if (generation.load() != ticket) return;
            const auto current = pending.back(); pending.pop_back();
            if (current.first.isSymbolicLink() || !current.first.isDirectory() || !visitedDirs.insert(pathKey(current.first.getFullPathName())).second) continue;
            for (const auto& child : juce::RangedDirectoryIterator(current.first, false, "*", juce::File::findFilesAndDirectories, juce::File::FollowSymlinks::no))
            {
                if (generation.load() != ticket) return;
                if (++visited > maximumVisited) { bounded = true; break; }
                const auto file = child.getFile(); if (file.isSymbolicLink()) continue;
                if (file.isDirectory()) { if (current.second < 16) pending.emplace_back(file, current.second + 1); else bounded = true; continue; }
                if (!file.hasFileExtension("wav;aif;aiff;flac;ogg;mp3")) continue;
                if (found.size() >= maximumEntries) { bounded = true; break; }
                const auto path = file.getFullPathName(); if (!safePath(path)) continue;
                found[pathKey(path)] = Entry { path, file.getSize(), file.getLastModificationTime().toMilliseconds(), false, {} };
            }
        }
        if (beforePublication) beforePublication();
        const juce::ScopedLock guard(lock);
        if (generation.load() != ticket) return;
        auto merged = entries;
        for (auto& pair : found)
        {
            if (auto old = merged.find(pair.first); old != merged.end()) { pair.second.favorite = old->second.favorite; pair.second.tags = old->second.tags; }
            if (merged.size() < maximumEntries || merged.count(pair.first)) merged[pair.first] = std::move(pair.second); else bounded = true;
        }
        const auto result = save(roots, merged);
        if (result.wasOk()) entries = std::move(merged);
        scanMessage = result.failed() ? "Scan could not be saved; previous index retained: " + result.getErrorMessage()
            : bounded ? "Scan limit reached; results are partial. Choose narrower folders. Missing paths remain visible." : "Scan complete. Missing paths remain visible until their folder is removed.";
        runningTicket = -1;
    }
};
