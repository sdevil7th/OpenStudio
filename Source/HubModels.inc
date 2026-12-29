// Included by ProductionTools.cpp. All methods run off the audio thread.
// Input may select a known pack, never a URL, interpreter, command, or output path.
namespace HubModels
{
#if JUCE_WINDOWS
constexpr auto interpreter = "env/Scripts/python.exe";
constexpr auto completion = "llama/llama-completion.exe";
#else
constexpr auto interpreter = "env/bin/python";
constexpr auto completion = "llama/llama-completion";
#endif
juce::File folder(const juce::String& model)
{
    if (model != "deformer" && model != "yue2" && model != "qwen4")
        fail("Unknown local model.");
    const auto root = OpenStudioProductionData::reviewRoot == juce::File()
        ? AIRuntimeMaintenance::dataRoot() : OpenStudioProductionData::reviewRoot;
    const auto path = root.getChildFile("HubModels").getChildFile(model + "-v1");
    if (path.isSymbolicLink()) fail("Cannot use a link as a model pack.");
    return path;
}

// Read the same atomic receipt as hub_models.py. Only two fixed directories
// are eligible, never an interpreter path supplied by the receipt.
juce::var readStatus(const juce::String& model, juce::File pack, juce::File* runtime)
{
    const auto manifest = pack.getChildFile("installed.json");
    const auto record = manifest.existsAsFile() && !manifest.isSymbolicLink() && manifest.getSize() <= 65536
        ? juce::JSON::parse(manifest) : juce::var();
    const auto* sizes = record["sizes"].getDynamicObject();
    const auto format = static_cast<int>(record["format"]);
    bool ready = record["model"].toString() == model && (format == 1 || format == 2)
        && sizes && sizes->getProperties().size() > 1;
    if (ready && format == 2)
    {
        const auto slot = record["slot"].toString();
        ready = slot == "pack-a" || slot == "pack-b";
        if (ready)
        {
            pack = pack.getChildFile(slot);
            ready = pack.isDirectory() && !pack.isSymbolicLink();
        }
    }
    if (ready && model != "qwen4")
        ready = pack.getChildFile(interpreter).existsAsFile();
    if (ready)
    {
        const auto has = [sizes](const char* name) { return sizes->hasProperty(juce::Identifier(name)); };
        if (model == "qwen4")
            ready = has(completion) && has("Qwen4-35B-A3B-UD-Q4_K_M-00001-of-00002.gguf")
                 && has("Qwen4-35B-A3B-UD-Q4_K_M-00002-of-00002.gguf");
        else if (model == "yue2")
            ready = has("YuE2-3B/model.safetensors") && has("YuE2-Vae/model.safetensors")
                 && has("yue2_infer-0.1.6-py3-none-any.whl");
        else
            ready = has("deformer_m.pt") && has("DeFormer.zip") && has("deformer/inference.py");
    }
    if (ready)
    {
        for (const auto& item : sizes->getProperties())
        {
            const auto name = item.name.toString();
            if (name.isEmpty() || name.contains("..") || name.containsAnyOf(":\\") || juce::File::isAbsolutePath(name)) { ready = false; break; }
            const auto file = pack.getChildFile(name);
            if (!file.isAChildOf(pack) || !file.existsAsFile() || file.isSymbolicLink()
                || file.getSize() != static_cast<juce::int64>(item.value)) { ready = false; break; }
        }
    }
    if (ready && runtime != nullptr)
        *runtime = pack.getChildFile(interpreter);
    auto result = object();
    put(result,"success",true);
    put(result,"model",model);
    put(result,"ready",ready);
    // This describes the installed runtime, not current free GPU memory.
    // Older installs have no probe result. Do not infer a failure from that.
    if (ready && model != "qwen4" && record["torchBackend"].isString())
    {
        put(result, "torchBackend", record["torchBackend"].toString().substring(0, 32));
        if (record["gpuVerified"].isBool())
            put(result, "gpuVerified", static_cast<bool>(record["gpuVerified"]));
    }
    return result;
}

juce::var status(const juce::String& model, juce::File* runtime = nullptr)
{
    return readStatus(model, folder(model), runtime);
}

juce::var execute(bool install, const juce::var& request, const juce::File& workspace,
                  const std::atomic<bool>& cancelled, const ProductionTools::Progress& report)
{
    const auto model = request["model"].toString();
    const auto pack = folder(model);
    juce::InterProcessLock access("OpenStudio-HubModels-" + model);
    if (!access.enter(0)) fail("This model is in use in another window.");
    const juce::ScopeGuard release { [&] { access.exit(); } };
    if (install && !(request["confirmed"].isBool() && static_cast<bool>(request["confirmed"])))
        fail("Confirm this download in AI Tools Setup.");
    juce::File python;
    if (!install && !static_cast<bool>(status(model, &python)["ready"]))
        fail("Open AI Tools Setup to install or repair this model.");
    if (!install && model == "deformer")
    {
        const auto source = media(request);
        if (!source.hasFileExtension("wav;aif;aiff;flac;ogg;mp3;wave"))
            fail("Choose a supported local audio clip.");
    }
    const auto json = juce::JSON::toString(request, true);
    if (json.getNumBytesAsUTF8() > 131072 || !workspace.getChildFile("request.json").replaceWithText(json, false, false, "\n"))
        fail("Could not prepare the local model request.");
    const auto exe = OpenStudioRuntime::executableFile();
    auto script = exe.getSiblingFile("scripts/hub_models.py");
   #if JUCE_MAC
    if (!script.existsAsFile()) script = exe.getParentDirectory().getSiblingFile("Resources/scripts/hub_models.py");
   #endif
    if (!script.existsAsFile()) fail("The model worker is missing. Repair OpenStudio.");
    juce::StringArray args;
    if (install || model == "qwen4")
        args = VoiceCloning::localModelPython(cancelled);
    else
        args.add(python.getFullPathName());
    if (args.isEmpty()) fail("Set up 64-bit Python 3.11, 3.12 or 3.13 with venv support first.");
    args.addArray({"-I","-B",script.getFullPathName(),install ? "setup" : "run",model,pack.getFullPathName(),workspace.getFullPathName()});
    if (cancelled.load()) fail("Local model task cancelled.");
    OwnedChildProcess child;
    auto env = OpenStudioAI::runtimeEnvironment();
    for (const auto* key : {"HF_TOKEN","HF_TOKEN_PATH","HF_STORED_TOKENS_PATH","HUGGING_FACE_HUB_TOKEN","PYTHONPATH","PYTHONHOME"})
        env.set(key, {});
    // Keep large temporary wheels on the same volume as the installed pack.
    const auto scratch = pack.getParentDirectory().getChildFile(".work-" + juce::Uuid().toString());
    if (scratch.createDirectory().failed()) fail("Cannot create a temporary folder beside the model.");
    const juce::ScopeGuard cleanup { [&] { if (!scratch.isSymbolicLink()) scratch.deleteRecursively(); } };
    for (const auto* key : {"TEMP","TMP","TMPDIR"}) env.set(key, scratch.getFullPathName());
    if (!child.start(args,0,env,-1,0,OwnedChildProcess::Priority::belowNormal)) fail("Could not launch the local model worker.");
    const auto progress = workspace.getChildFile("progress.json");
    const auto deadline = juce::Time::getMillisecondCounterHiRes() + 12.0 * 3600000.0;
    juce::String last;
    double lastFraction = -1.0;
    while (child.isRunning())
    {
        if (cancelled.load() || juce::Time::getMillisecondCounterHiRes() >= deadline)
        {
            if (!child.terminateAndWait(5000)) fail("The model worker did not stop. Restart OpenStudio before retrying.");
            fail(cancelled.load() ? "Local model task cancelled." : "Local model task timed out.");
        }
        if (report && progress.getSize() > 0 && progress.getSize() < 4096)
        {
            const auto line = juce::JSON::parse(progress);
            const auto phase = line["phase"].toString();
            const auto fraction = juce::jlimit(0.0, 1.0, static_cast<double>(line["fraction"]));
            if (phase.isNotEmpty() && (phase != last || fraction != lastFraction))
            {
                last = phase;
                lastFraction = fraction;
                report(phase, fraction);
            }
        }
        juce::Thread::sleep(180);
    }
    const auto result = workspace.getChildFile("result.json");
    if (!result.existsAsFile() || result.getSize() > 131072) fail("The model worker stopped without a result. Check available memory.");
    const auto reply = juce::JSON::parse(result);
    if (child.getExitCode()!=0 || !static_cast<bool>(reply["success"]) || reply["model"].toString()!=model)
        fail(reply["error"].toString().isNotEmpty() ? reply["error"].toString() : "Local model task failed.");
    return reply;
}
}
