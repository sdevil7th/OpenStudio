#pragma once
#include "ProjectFileStore.h"
#include <set>

// Control/file-worker only. This is application session state, not a project file.
namespace ProjectTabSession
{
    inline constexpr size_t maximumBytes = 64u * 1024u * 1024u;
    inline bool valid(const juce::String& json)
    {
        if (json.getNumBytesAsUTF8() > maximumBytes) return false;
        const auto data = juce::JSON::parse(json);
        const auto* documents = data["documents"].getArray();
        if (!data.isObject() || static_cast<int>(data["version"]) != 1 || !documents || documents->isEmpty() || documents->size() > 8) return false;
        std::set<juce::String> ids;
        for (const auto& document : *documents)
        {
            const auto id = document["id"].toString();
            if (!document.isObject() || id.isEmpty() || id.length() > 128 || id.containsOnly("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-") == false
                || !ids.insert(id).second || !document["name"].isString() || document["name"].toString().length() > 256
                || !document["isModified"].isBool() || !document["data"].isObject() || !document["data"]["tracks"].isArray() || !document["view"].isObject()
                || !(document["projectPath"].isVoid() || document["projectPath"].isUndefined() || document["projectPath"].isString()) || document["projectPath"].toString().length() > 4096) return false;
        }
        return ids.count(data["activeTabId"].toString()) == 1;
    }
    inline juce::Result write(const juce::File& file, const juce::String& json)
    {
        if (!valid(json)) return juce::Result::fail("Invalid or oversized project-tab session.");
        if (const auto directory = file.getParentDirectory().createDirectory(); directory.failed())
            return directory;
        return ProjectFileStore::saveJsonDocument(file, json);
    }
    inline juce::String read(const juce::File& file)
    {
        if (!file.existsAsFile()) return {};
        if (file.getSize() > static_cast<juce::int64>(maximumBytes) || file.isSymbolicLink()) return {};
        const auto json = file.loadFileAsString(); return valid(json) ? json : juce::String();
    }
    inline juce::File storageFile()
    {
        juce::StringArray arguments; arguments.addTokens(juce::JUCEApplicationBase::getCommandLineParameters(), true); arguments.trim();
        for (auto& argument : arguments) argument = argument.unquoted();
        const int report = arguments.indexOf("--report");
        if (arguments.contains("--ui-performance-review") && report >= 0 && report + 1 < arguments.size() && juce::File::isAbsolutePath(arguments[report + 1]))
            return juce::File(arguments[report + 1]).getParentDirectory().getChildFile("project-tab-session.json");
        return juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory).getChildFile("OpenStudio").getChildFile("ProjectTabs").getChildFile("session.json");
    }
}
