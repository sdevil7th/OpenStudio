// "windows-local" is the historical project format's stock discriminator.
// New speech IDs are engine-specific. A retained voice is never remapped.
constexpr auto stockVersion = "espeakng-loader-0.2.4";
juce::File stockHome() { return OpenStudioProductionData::directory("StockSpeech"); }

juce::File stockRoot(const juce::String& parent)
{
    if (parent.isEmpty()) return stockHome().getChildFile(stockVersion);
    if (parent.length() > 2048 || !juce::File::isAbsolutePath(parent) || parent.startsWith("\\\\"))
        fail("Choose a local drive for offline stock speech.");
    const juce::File directory(parent);
    if (!directory.isDirectory() || directory.isSymbolicLink())
        fail("Reconnect the selected stock speech drive or choose another folder.");
    const auto app = directory.getChildFile("OpenStudio");
    if (app.isSymbolicLink()) fail("The stock voice directory cannot be a link.");
    return app.getChildFile(stockVersion);
}

juce::File selectedStockRoot()
{
    const auto file = stockHome().getChildFile("location.json");
    if (file.isSymbolicLink() || stockHome().isSymbolicLink()) fail("Invalid stock speech location.");
    if (!file.existsAsFile()) return stockRoot({});
    if (file.getSize() > 16384) fail("Choose the stock speech folder again.");
    const auto config = juce::JSON::parse(file);
    if (!config["parent"].isString()) fail("Choose the stock speech folder again.");
    return stockRoot(config["parent"].toString());
}

juce::var voices()
{
    auto result = object();
    put(result,"success",true);
    put(result,"available",false);
    put(result,"voices",juce::Array<juce::var>{});
    put(result,"canSetup",true);
    put(result,"reason","Install Stock voices in AI Tools Setup to generate speech. Existing recordings remain available.");
    try
    {
        const auto engine = selectedStockRoot();
        put(result,"installPath",engine.getFullPathName());
        const auto catalog = engine.getChildFile("catalog.json");
        if (engine.isSymbolicLink() || catalog.isSymbolicLink() || !catalog.existsAsFile()
            || !engine.getChildFile("espeak-ng-data/phontab").existsAsFile() || catalog.getSize() > 65536)
            return result;
        const auto data = juce::JSON::parse(catalog);
        if (data["engine"].toString() != stockVersion || !data["voices"].isArray()
            || data["voices"].size() < 1 || data["voices"].size() > 128) return result;
        const auto binary = data["binary"].toString();
        if (!juce::StringArray{"libespeak-ng.dylib","libespeak-ng.so","espeak-ng.dll"}.contains(binary)
            || !engine.getChildFile(binary).existsAsFile() || engine.getChildFile(binary).isSymbolicLink()) return result;
        put(result,"available",true); put(result,"reason",""); put(result,"voices",data["voices"]);
    }
    catch (const std::exception& e) { put(result,"reason",juce::String::fromUTF8(e.what())); }
    return result;
}

juce::var stockWorker(const juce::File& root, const juce::File& scratch, bool setup,
                      const juce::var& job, const std::atomic<bool>& cancelled, juce::MemoryBlock& audio)
{
    auto assets = OpenStudioRuntime::executableFile().getParentDirectory();
   #if JUCE_MAC
    assets = assets.getSiblingFile("Resources");
   #endif
    const auto worker = assets.getChildFile("scripts/stock_speech.py");
    if (!worker.existsAsFile()) fail("The stock speech worker is missing. Reinstall OpenStudio.");
    if (root.isSymbolicLink() || scratch.isSymbolicLink() || scratch.createDirectory().failed())
        fail("Cannot access the stock voice workspace.");
    const auto python = SessionExchange::stockInterpreter(cancelled);
    if (!python.existsAsFile()) fail("Offline stock speech needs 64-bit Python 3.10 or newer.");
    const auto prefix = scratch.getChildFile(juce::Uuid().toString());
    const auto input = prefix.withFileExtension("json"), report = prefix.withFileExtension("result"), wav = prefix.withFileExtension("wav");
    const juce::ScopeGuard cleanup{[&]{ input.deleteFile(); report.deleteFile(); wav.deleteFile(); }};
    juce::StringArray args{python.getFullPathName(),"-I","-B","-S",worker.getFullPathName(),
                           "--root",root.getFullPathName(),"--result",report.getFullPathName()};
    if (setup) args.add("--setup");
    else
    {
        if (!input.replaceWithText(juce::JSON::toString(job))) fail("Cannot stage the stock speech request.");
        args.addArray({"--input",input.getFullPathName(),"--output",wav.getFullPathName()});
    }
    if (cancelled.load()) fail("Stock speech cancelled.");
    OwnedChildProcess process;
    if (!process.start(args,0)) fail("Could not start the offline stock speech worker.");
    const double deadline = juce::Time::getMillisecondCounterHiRes() + (setup ? 240000.0 : 90000.0);
    while (process.isRunning() && !cancelled.load() && juce::Time::getMillisecondCounterHiRes() < deadline)
        juce::Thread::sleep(20);
    if (!process.retirementConfirmed())
    {
        if (!process.terminateAndWait()) fail("The stock speech worker could not be stopped.");
        fail(cancelled.load() ? "Stock speech cancelled." : "Stock speech timed out.");
    }
    if (cancelled.load()) fail("Stock speech cancelled.");
    if (!report.existsAsFile() || report.isSymbolicLink() || report.getSize() > 131072)
        fail("The stock voice engine could not finish. Check the installation and Python runtime.");
    const auto reply = juce::JSON::parse(report);
    if (process.getExitCode() != 0 || !reply["success"].isBool() || !static_cast<bool>(reply["success"]))
        fail(reply["error"].toString().isNotEmpty() ? reply["error"].toString().substring(0,1000) : "Offline stock speech failed.");
    if (!setup && (!wav.existsAsFile() || wav.isSymbolicLink() || wav.getSize() > 16*1024*1024 || !wav.loadFileAsData(audio)))
        fail("The generated stock speech WAV is missing or exceeds the output limit.");
    return reply;
}

juce::var installStock(const juce::var& options,const std::atomic<bool>& cancelled)
{
    if (!options["confirmed"].isBool() || !static_cast<bool>(options["confirmed"])
        || (options.hasProperty("installParent") && !options["installParent"].isString()))
        fail("Confirm the offline stock voice download and its destination.");
    VoiceRuntimeLock lock("OpenStudio-stock-speech-install");
    if (!lock.enter(0)) fail("Another stock voice installation is running.");
    const juce::ScopeGuard unlock{[&]{lock.exit();}};
    const auto parent = options["installParent"].toString();
    const auto root = stockRoot(parent);
    const auto file = stockHome().getChildFile("location.json");
    if (stockHome().isSymbolicLink() || file.isSymbolicLink() || root.isSymbolicLink() || root.getParentDirectory().createDirectory().failed()
        || root.getParentDirectory().getBytesFreeOnVolume() < 64 * 1024 * 1024)
        fail("Choose a writable folder with at least 64 MiB free for stock voices.");
    juce::MemoryBlock unused;
    stockWorker(root,stockHome(),true,{},cancelled,unused);
    auto config = object(); put(config,"parent",parent);
    if (!ProjectFileStore::saveJsonDocument(file,juce::JSON::toString(config)))
        fail("Stock voices were installed, but the location could not be saved.");
    auto catalog = voices();
    if (!static_cast<bool>(catalog["available"])) fail("Stock voices failed the installation check.");
    put(catalog,"published",true);
    return catalog;
}

juce::MemoryBlock generateStock(const juce::File& folder, const juce::String& text, const juce::String& voiceId,
                                double rate, double pitch, const juce::String& language, juce::var& job,
                                const std::atomic<bool>& cancelled)
{
    const auto catalog = voices();
    if (!static_cast<bool>(catalog["available"])) fail(catalog["reason"].toString());
    juce::var selected;
    for (const auto& voice : *catalog["voices"].getArray())
        if (voice["id"].toString() == voiceId && voiceId.startsWith("espeak-ng:")) { selected = voice; break; }
    if (!selected.isObject()) fail("This stock voice is unavailable. Select a new stock voice. Your earlier recordings are unchanged.");
    const auto tag = selected["language"].toString();
    if (language.isNotEmpty() && language != tag) fail("The selected stock voice language changed. Refresh voices.");
    const auto assigned = job["cue"]["assignment"]["language"].toString().toLowerCase();
    if (assigned.isNotEmpty() && assigned != "und" && assigned.upToFirstOccurrenceOf("-",false,false) != tag.toLowerCase().upToFirstOccurrenceOf("-",false,false))
        fail("The selected voice does not match the saved dialogue language.");
    auto request = object();
    put(request,"text",text); put(request,"voiceId",voiceId); put(request,"language",tag);
    put(request,"rate",rate); put(request,"pitch",pitch);
    if (job.hasProperty("script")) put(request,"ssml",stockSpeechSsml(job["script"],tag));
    juce::MemoryBlock bytes;
    const auto reply = stockWorker(selectedStockRoot(),folder,false,request,cancelled,bytes);
    if (reply["voiceId"] != selected["id"] || reply["language"] != selected["language"] || reply["name"] != selected["name"])
        fail("The stock engine returned a different voice. Refresh stock voices.");
    put(job,"voiceName",selected["name"]); put(job,"language",tag);
    if (const auto* onsets = reply["wordOnsets"].getArray())
    {
        if (onsets->isEmpty() || onsets->size() > 512) fail("Invalid stock word timing count.");
        double last = -1.0;
        for (const auto& event : *onsets)
        {
            const double at = static_cast<double>(event["at"]);
            if (!event["word"].isString() || event["word"].toString().trim().isEmpty() || event["word"].toString().length()>1000
                || !(event["at"].isInt() || event["at"].isDouble()) || !std::isfinite(at) || at < 0 || at <= last || at >= 60)
                fail("Invalid stock word timing.");
            last = at;
        }
        put(job,"wordOnsets",reply["wordOnsets"]);
    }
    return bytes;
}
