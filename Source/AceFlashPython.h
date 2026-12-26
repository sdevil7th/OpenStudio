#pragma once

#include <JuceHeader.h>
#include <filesystem>
#include <functional>

// Only the standard-library Flash connector needs this fallback. The model
// runtime belongs to ACE Music. Leave Python's isolated _pth file untouched.
namespace AceFlashPython
{
#if JUCE_WINDOWS && JUCE_64BIT && JUCE_INTEL
inline bool supported() { return true; }

namespace detail
{
inline constexpr auto folderName = "flash-python-3.14.11";
inline constexpr int fileCount = 37;

// Hash the sorted UTF-8 lines "filename size\n" for a fast lookup, or
// "filename sha256\n" during installation. Both include LICENSE.txt and
// reject added files in the interpreter's DLL and module search directory.
inline bool matches(const juce::File& folder, bool checkContents)
{
    if (!folder.isDirectory() || folder.isSymbolicLink()) return false;
    juce::StringArray lines;
    for (const auto& entry : juce::RangedDirectoryIterator(folder, false, "*", juce::File::findFilesAndDirectories))
    {
        const auto file = entry.getFile();
        const auto size = entry.getFileSize();
        if (lines.size() >= fileCount || entry.isDirectory() || file.isSymbolicLink()
            || size <= 0 || size > 7 * 1024 * 1024)
            return false;
        lines.add(file.getFileName() + " " + (checkContents ? juce::SHA256(file).toHexString()
                                                            : juce::String(size)) + "\n");
    }
    if (lines.size() != fileCount) return false;
    lines.sort(false);
    const auto manifest = lines.joinIntoString("");
    return juce::SHA256(manifest.toRawUTF8(), manifest.getNumBytesAsUTF8()).toHexString()
        == (checkContents ? "105cd501e614ecf20d07cccdb065a537edcba73e887cb589df235e8b3d1edea3"
                          : "a8dcdc4d2ba105847f539f5bfd657c002314b6d128815d0e132e42eded3c13c2");
}
}

inline juce::File find(const juce::File& data)
{
    if (data == juce::File() || data.isRoot()) return {};
    const auto folder = data.getChildFile(detail::folderName);
    return detail::matches(folder, false) ? folder.getChildFile("python.exe") : juce::File();
}

// Called on the setup worker, after the user chooses to install Flash.
inline juce::Result install(const juce::File& data, const std::function<bool()>& cancelled)
{
    using Result = juce::Result;
    const auto stopped = [&] { return cancelled && cancelled(); };
    const auto aborted = Result::fail("Flash setup cancelled.");
    if (stopped()) return aborted;
    if (data == juce::File() || data.isRoot() || data.createDirectory().failed())
        return Result::fail("Cannot create the OpenStudio data folder. Check its permissions.");

    const auto target = data.getChildFile(detail::folderName);
    if (target.exists() || target.isSymbolicLink())
        return detail::matches(target, true) ? Result::ok()
            : Result::fail("Move the damaged flash-python-3.14.11 folder out of OpenStudio's data folder and retry.");
    if (data.getBytesFreeOnVolume() < 32 * 1024 * 1024)
        return Result::fail("Free 32 MB on the OpenStudio data drive for the Flash connector.");

    // https://www.python.org/downloads/release/python-31411/ (64-bit embeddable package)
    constexpr int bytes = 12663205;
    constexpr auto digest = "52b9775fe08eb7344068fb2ea161482cd78fdccbbe921603271cd60aaaec5964";
    const juce::URL url("https://www.python.org/ftp/python/3.14.11/python-3.14.11-embed-amd64.zip");
    const auto deadline = juce::Time::getMillisecondCounterHiRes() + 120000.0;
    int status = 0;
    auto stream = url.createInputStream(juce::URL::InputStreamOptions(juce::URL::ParameterHandling::inAddress)
        .withConnectionTimeoutMs(8000).withNumRedirectsToFollow(0).withStatusCode(&status));
    if (stopped()) return aborted;
    if (!stream || status != 200)
        return Result::fail("Could not download Python for Flash. Check the connection to python.org and retry.");
    const auto invalid = Result::fail("The Flash Python download failed verification. Retry setup.");
    const auto length = stream->getTotalLength();
    if (length >= 0 && length != bytes) return invalid;
    juce::MemoryBlock archive(bytes);
    for (int used = 0; used < bytes;)
    {
        if (stopped()) return aborted;
        if (juce::Time::getMillisecondCounterHiRes() >= deadline)
            return Result::fail("The Flash Python download timed out. Retry setup.");
        const int count = stream->read(static_cast<char*>(archive.getData()) + used, juce::jmin(65536, bytes - used));
        if (count <= 0) return stopped() ? aborted : invalid;
        used += count;
    }
    char extra = 0;
    if (length < 0 && stream->read(&extra, 1) != 0) return invalid;
    stream.reset();
    if (stopped()) return aborted;
    if (juce::SHA256(archive).toHexString() != digest) return invalid;

    juce::MemoryInputStream input(archive, false);
    juce::ZipFile zip(input);
    if (zip.getNumEntries() != detail::fileCount) return invalid;
    const auto stage = data.getChildFile("flash-python-tmp-" + juce::Uuid().toString());
    std::error_code error;
    const auto path = [](const juce::File& f) { return std::filesystem::path(f.getFullPathName().toWideCharPointer()); };
    if (!std::filesystem::create_directory(path(stage), error))
        return Result::fail("Could not prepare the Flash Python folder. Check available space and permissions.");
    const juce::ScopeGuard cleanup { [&] { (void) stage.deleteRecursively(false); } };
    for (int i = 0; i < zip.getNumEntries(); ++i)
    {
        if (stopped()) return aborted;
        const auto* entry = zip.getEntry(i);
        if (entry == nullptr || entry->isSymbolicLink || entry->filename.containsAnyOf("/\\:")) return invalid;
        if (zip.uncompressEntry(i, stage, juce::ZipFile::OverwriteFiles::no, juce::ZipFile::FollowSymlinks::no).failed())
            return Result::fail("Could not unpack Python for Flash. Check available space and retry.");
    }
    if (!detail::matches(stage, true)) return invalid;
    if (stopped()) return aborted;
    // A same-volume rename publishes every file at once. A concurrent installer
    // may have won the race. Never remove or overwrite its directory.
    std::filesystem::rename(path(stage), path(target), error);
    if (error && !detail::matches(target, true))
        return Result::fail("Could not finish installing Python for Flash. Check folder permissions and retry.");
    return Result::ok();
}
#else
inline bool supported() { return false; }
inline juce::File find(const juce::File&) { return {}; }
inline juce::Result install(const juce::File&, const std::function<bool()>&)
{
    return juce::Result::fail("Automatic Python setup for Flash requires 64-bit Windows on x64.");
}
#endif
}
