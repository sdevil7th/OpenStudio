// Runs on a production task thread. Python discovery and pack management never touch the audio callback.
juce::StringArray speechPython(const juce::Array<int>& minorVersions, const std::atomic<bool>& cancelled, bool forInstallation=false)
{
    juce::StringArray interpreters, launchers;
    auto add = [](juce::StringArray& candidates, const juce::File& file)
    {
        if (file.existsAsFile()) candidates.addIfNotAlreadyThere(file.getFullPathName(), true);
    };
#if JUCE_WINDOWS
    const juce::FileSearchPath paths(juce::SystemStats::getEnvironmentVariable("PATH", {}));
    for (const auto minor : minorVersions)
    {
        const auto key = "Software\\Python\\PythonCore\\3." + juce::String(minor) + "\\InstallPath";
        for (const auto hive : { HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE })
        {
            wchar_t path[32768]{};
            DWORD size = sizeof(path);
            if (RegGetValueW(hive, key.toWideCharPointer(), L"ExecutablePath", RRF_RT_REG_SZ | RRF_SUBKEY_WOW6464KEY,
                             nullptr, path, &size) == ERROR_SUCCESS && juce::File::isAbsolutePath(juce::String(path)))
                add(interpreters, juce::File(juce::String(path)));
            else
            {
                size = sizeof(path);
                if (RegGetValueW(hive, key.toWideCharPointer(), nullptr, RRF_RT_REG_SZ | RRF_SUBKEY_WOW6464KEY,
                                 nullptr, path, &size) == ERROR_SUCCESS && juce::File::isAbsolutePath(juce::String(path)))
                    add(interpreters, juce::File(juce::String(path)).getChildFile("python.exe"));
            }
        }
    }
    for (const auto* name : { "SYSTEMROOT", "LOCALAPPDATA" })
    {
        const auto value = juce::SystemStats::getEnvironmentVariable(name, {});
        if (juce::File::isAbsolutePath(value))
            add(launchers, juce::File(value).getChildFile(juce::String(name)=="SYSTEMROOT" ? "py.exe" : "Programs/Python/Launcher/py.exe"));
    }
    for (int i = 0; i < paths.getNumPaths(); ++i)
    {
        const auto directory = paths[i];
        add(launchers, directory.getChildFile("py.exe"));
        if (!directory.getFullPathName().containsIgnoreCase("WindowsApps"))
        {
            // Python Install Manager publishes a versioned executable for each
            // installed interpreter even when the default python.exe is newer.
            for (const auto minor : minorVersions)
            {
                const auto stem = "python3." + juce::String(minor);
                add(interpreters, directory.getChildFile(stem + "-64.exe"));
                add(interpreters, directory.getChildFile(stem + ".exe"));
            }
            for (const auto* name : { "python.exe", "python3.exe" }) add(interpreters, directory.getChildFile(name));
        }
    }
#else
    // GUI launches often inherit a shorter PATH than a login shell. Only
    // consider absolute directories. FileSearchPath parses ';' on Unix too.
    juce::StringArray paths;
    paths.addTokens(juce::SystemStats::getEnvironmentVariable("PATH", {}), ":", "");
    paths.addArray({ "/usr/local/bin", "/usr/bin" });
    paths.add(juce::File::getSpecialLocation(juce::File::userHomeDirectory).getChildFile(".local/bin").getFullPathName());
   #if JUCE_MAC
    paths.add("/opt/homebrew/bin");
    for (const auto minor : minorVersions)
    {
        const auto version = "3." + juce::String(minor);
        paths.add("/Library/Frameworks/Python.framework/Versions/" + version + "/bin");
        paths.add("/opt/homebrew/opt/python@" + version + "/bin");
    }
   #endif
    for (const auto& path : paths)
    {
        if (!path.startsWithChar('/')) continue;
        const juce::File directory(path);
        for (const auto minor : minorVersions)
            add(interpreters, directory.getChildFile("python3." + juce::String(minor)));
        add(interpreters, directory.getChildFile("python3"));
    }
#endif
    auto matches = [&](juce::StringArray command, int minor)
    {
        if (cancelled.load()) fail("Speech setup cancelled during Python discovery.");
        // A version match alone can select Rosetta or a system Python without
        // venv. Keep searching until the candidate can provision this pack.
        juce::String script = "import sys;";
        if (forInstallation)
        {
            script += "import platform,venv,ensurepip;";
           #if JUCE_MAC
            script += "arch=platform.machine().lower()=='arm64';";
           #else
            script += "arch=platform.machine().lower() in ('x86_64','amd64');";
           #endif
            script += "sys.exit(1) if not arch or sys.implementation.name!='cpython' else None;";
        }
        script += "sys.exit(17 if sys.maxsize>2**32 and sys.version_info[:2]==(3," + juce::String(minor) + ") else 1)";
        command.addArray({ "-I", "-B", "-S", "-c", script });
        OwnedChildProcess probe;
        juce::StringPairArray settings;
        settings.set("PYTHON_MANAGER_AUTOMATIC_INSTALL", "false");
        settings.set("PYLAUNCHER_ALLOW_INSTALL", "");
        settings.set("PYLAUNCHER_ALWAYS_INSTALL", "");
        if (!probe.start(command, 0, settings)) return false;
        const auto deadline = juce::Time::getMillisecondCounterHiRes() + 3000.0;
        while (!cancelled.load() && probe.isRunning() && juce::Time::getMillisecondCounterHiRes() < deadline) juce::Thread::sleep(10);
        if (!probe.retirementConfirmed() && !probe.terminateAndWait(3000))
        {
            retirementFault.store(true);
            fail("Python discovery did not retire. Restart the app before retrying.");
        }
        if (cancelled.load()) fail("Speech setup cancelled during Python discovery.");
        return probe.getExitCode() == 17;
    };
    for (auto minor : minorVersions)
    {
        for (const auto& exe : interpreters)
            if (matches({exe}, minor)) return {exe};
        for (const auto& exe : launchers)
        {
            juce::StringArray command {exe, "-3." + juce::String(minor)};
            if (matches(command, minor)) return command;
        }
    }
    return {};
}

bool stampedSpeechPack(const juce::File& directory, const juce::String& provider)
{
    const auto stamp = directory.getChildFile(".openstudio-pack");
    plain(stamp);
    return directory.isDirectory() && stamp.existsAsFile() && stamp.getSize() == static_cast<juce::int64>(provider.getNumBytesAsUTF8())
        && stamp.loadFileAsString() == provider;
}

juce::Array<juce::File> ownedSpeechPackFolders(const juce::File& root)
{
    juce::Array<juce::File> result;
    const auto parent = root.getParentDirectory();
    plain(root);
    for (const auto& suffix : { "", ".previous", ".removing" })
    {
        const auto candidate = root.getSiblingFile(root.getFileName() + suffix);
        if (!candidate.exists()) continue;
        if (stampedSpeechPack(candidate,root.getFileName()) || (juce::String(suffix) == ".removing" && candidate.isDirectory()
                                               && candidate.getNumberOfChildFiles(juce::File::findFilesAndDirectories) == 0))
            result.add(candidate);
    }
    const auto prefix = root.getFileName() + ".install-";
    for (const auto& stage : parent.findChildFiles(juce::File::findDirectories, false, prefix + "*"))
    {
        const auto id = stage.getFileName().substring(prefix.length());
        // tempfile.mkdtemp uses eight characters from this alphabet.
        if (id.length() == 8 && id.containsOnly("abcdefghijklmnopqrstuvwxyz0123456789_") && stampedSpeechPack(stage,root.getFileName()))
            result.add(stage);
    }
    return result;
}

bool erasePackEntry(const juce::File& entry, const std::atomic<bool>& cancelled)
{
    if (cancelled.load()) fail("Speech pack removal paused. Choose Remove again to finish.");
#if JUCE_WINDOWS
    const auto path = entry.getFullPathName();
    const auto attrs = GetFileAttributesW(path.toWideCharPointer());
    if (attrs == INVALID_FILE_ATTRIBUTES) return false;
    if (attrs & FILE_ATTRIBUTE_REPARSE_POINT)
        return ((attrs & FILE_ATTRIBUTE_DIRECTORY) ? RemoveDirectoryW(path.toWideCharPointer()) : DeleteFileW(path.toWideCharPointer())) != 0;
#else
    if (entry.isSymbolicLink()) return entry.deleteFile();
#endif
    if (entry.isDirectory())
        for (const auto& child : entry.findChildFiles(juce::File::findFilesAndDirectories, false))
            if (!erasePackEntry(child, cancelled)) return false;
    return entry.deleteFile();
}

// Preserve the ownership marker until the final unlink. A sharing violation or
// cancellation leaves a recognizable directory for the next attempt.
bool eraseStampedDirectory(const juce::File& directory, const std::atomic<bool>& cancelled)
{
    if (cancelled.load()) fail("Speech pack operation cancelled.");
    for (const auto& child : directory.findChildFiles(juce::File::findFilesAndDirectories, false))
        if (child.getFileName() != ".openstudio-pack" && !erasePackEntry(child, cancelled)) return false;
    return directory.getChildFile(".openstudio-pack").deleteFile() && directory.deleteFile();
}

// Setup holds the same interprocess lock as removal. Restore the published
// directory before querying Python, checking a snapshot or reserving space.
// Never promote a staging folder, even if it happens to have a receipt.
void recoverSpeechPack(const juce::File& root, const juce::File& source, const std::atomic<bool>& cancelled)
{
    const auto backup = root.getSiblingFile(root.getFileName() + ".previous");
    const auto folders = ownedSpeechPackFolders(root);
    if (backup.exists() && !folders.contains(backup))
        fail("The previous speech pack is unrecognized. Its contents have been preserved.");
    if (backup.exists() && !root.exists())
    {
       #if JUCE_WINDOWS
        if (!MoveFileW(backup.getFullPathName().toWideCharPointer(), root.getFullPathName().toWideCharPointer()))
       #else
        if (!backup.moveFileTo(root))
       #endif
            fail("Cannot restore the previous speech pack. Close any process using its files and retry.");
    }

    const auto prefix = root.getFileName() + ".install-";
    for (const auto& stage : folders)
    {
        if (!stage.getFileName().startsWith(prefix)) continue;
        if (source != juce::File() && (source == stage || source.isAChildOf(stage)))
            fail("Choose a model snapshot outside the temporary speech installation.");
        if (!eraseStampedDirectory(stage, cancelled))
            fail("Cannot clear the interrupted speech installation. Close files in use and retry.");
    }
}

// Move to a fixed quarantine on the same volume first. Keep its ownership stamp
// until the final unlink so cancellation or a sharing violation is recoverable.
bool removeOwnedSpeechPack(const juce::File& root, const std::atomic<bool>& cancelled)
{
    const auto quarantine = root.getSiblingFile(root.getFileName() + ".removing");
    auto folders = ownedSpeechPackFolders(root);
    if (quarantine.exists() && !folders.contains(quarantine))
        fail("The recovery folder is unrecognized. Its contents have been preserved.");
    if (root.exists() && !folders.contains(root))
        fail("This folder is not an OpenStudio-owned speech pack. Its contents have been preserved.");
    if (folders.removeFirstMatchingValue(quarantine) >= 0) folders.insert(0, quarantine);
    for (const auto& folder : folders)
    {
        if (cancelled.load()) fail("Speech pack removal cancelled.");
        if (folder != quarantine && (quarantine.exists() || !folder.moveFileTo(quarantine)))
            fail("The speech pack is in use. Close any process using its files and retry removal.");
        if (!eraseStampedDirectory(quarantine, cancelled))
            fail("Speech pack removal is incomplete. Choose Remove again to finish.");
    }
    return !folders.isEmpty();
}
