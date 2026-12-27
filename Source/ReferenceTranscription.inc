// Included by VoiceCloning.cpp: shared reference/runtime leases and account vault.
constexpr const char* asrModelId = "whisper-tiny-en-cpu-v1";
bool multilingualAlignment(const juce::String& language)
{
    if (language == "es" || language == "de") return true;
    if (language.isEmpty() || language == "en") return false;
    fail("Choose a saved English, Spanish or German cue.");
}
bool asrReady(bool multilingual = false)
{
    if (!cloneSupported || !ready()) return false;
    const auto folder = runtime().getChildFile(multilingual ? "alignment-multilingual" : "reference-asr");
    const auto file = folder.getChildFile("ready.json"); plain(file);
    if (!file.existsAsFile() || file.getSize() > 4096) return false;
    const auto record = juce::JSON::parse(file);
    const auto manifestFile=assets().getChildFile(multilingual ? "alignment-multilingual-model.json" : "reference-asr-model.json");
    if(record["id"].toString()!=(multilingual ? "whisper-tiny-multilingual-cpu-v1" : asrModelId)||record["manifestSha256"].toString()!=juce::SHA256(manifestFile).toHexString())return false;
    const auto manifest=juce::JSON::parse(manifestFile);
    if(!manifest["files"].isArray()||manifest["files"].size()!=12)return false;
    // Explicit status checks must expose Repair/Setup again for missing or
    // damaged weights; a stale ready marker must not trap the user in failure.
    for(const auto& item:*manifest["files"].getArray())
    {
        const auto name=item["path"].toString();
        if(name.isEmpty()||name.containsAnyOf("/\\")||name=="..")return false;
        const auto asset=folder.getChildFile("model").getChildFile(name);plain(asset);
        if(!asset.existsAsFile()||asset.getSize()!=static_cast<juce::int64>(item["size"])
           ||juce::SHA256(asset).toHexString()!=item["sha256"].toString())return false;
    }
    return true;
}
juce::var readTranscriptionDraft(const juce::File& root, const juce::var& options)
{
    const auto id = identity(options["referenceId"]);
    VoiceRuntimeLock lock("OpenStudio-voice-reference-" + id);
    if (!lock.enter(0)) fail("Finish the reference task before loading its draft.");
    const juce::ScopeGuard unlock { [&] { lock.exit(); } };
    const auto ref = readReference(root, id);
    expectTranscript(ref, options);
    if (ref["sha256"] != options["referenceHash"]) fail("The reference changed before loading its draft.");
    const auto envelope = options["draftEnvelope"].toString();
    juce::MemoryOutputStream bytes;
    if (envelope.isEmpty() || envelope.length() > 60000 || !juce::Base64::convertFromBase64(bytes, envelope)) fail("Invalid protected transcription draft.");
    auto clear = crypt(bytes.getMemoryBlock(), false);
    const juce::ScopeGuard erase { [&] { clear.fillWith(0); } };
    const auto value = juce::JSON::parse(juce::String::fromUTF8(static_cast<const char*>(clear.getData()), static_cast<int>(clear.getSize())));
    if (static_cast<int>(value["version"]) != 1 || value["model"].toString() != asrModelId
        || juce::JSON::toString(value["reference"]) != juce::JSON::toString(publicReference(ref))) fail("This draft belongs to an older or different reference. Transcribe again explicitly.");
    const auto words = transcriptText(value["transcriptText"]);
    if (words.isEmpty()) fail("No reference words were recognized. Enter them manually.");
    auto result = object(); put(result, "success", true); put(result, "reference", publicReference(ref));
    put(result, "transcriptText", words); put(result, "model", asrModelId);
    return result; // Explicit editor read only. Never save/auto-accept recognized words.
}
juce::File alignmentSource(const juce::var& path, bool pictureAudio = false)
{
    const auto name = path.toString();
    if (!path.isString() || name.length() > 32768 || !juce::File::isAbsolutePath(name)
        || name.startsWith("\\\\") || name.startsWith("//"))
        fail("Choose a local retained WAV or FLAC for word alignment.");
    const juce::File file(name);
   #if JUCE_WINDOWS
    const auto drive = file.getFullPathName().substring(0, 3);
    if (GetDriveTypeW(drive.toWideCharPointer()) == DRIVE_REMOTE) fail("Copy the take to local storage before aligning it.");
   #endif
    plain(file);
    if (pictureAudio) {
        if (!file.hasFileExtension("wav") || !file.existsAsFile() || file.getSize() <= 0 || file.getSize() > 8LL * 1024 * 1024 * 1024)
            fail("Choose an available linked picture with prepared audio.");
        return file;
    }
    if (!file.hasFileExtension("wav;flac") || !file.existsAsFile() || file.getSize() <= 0 || file.getSize() > 128LL * 1024 * 1024)
        fail("Use a local retained WAV or FLAC under 128 MiB.");
    return file;
}

juce::var verifyAlignmentSource(const juce::var& options)
{
    const auto source = alignmentSource(options["filePath"]);
    const auto hash = options["sourceSha256"].toString();
    if (hash.length() != 64 || !hash.containsOnly("0123456789abcdef") || juce::SHA256(source).toHexString() != hash)
        fail("The retained audio changed. Align this take again.");
    auto reply = object(); put(reply,"success",true); return reply;
}

juce::var inspectAlignmentSource(const juce::var& options)
{
    const auto source = alignmentSource(options["filePath"]);
    const auto offset = number(options["offset"], 0, 86400);
    const auto duration = number(options["duration"], .5, 20);
    const auto bytes = source.getSize();
    const auto modified = source.getLastModificationTime();
    juce::AudioFormatManager formats;
    formats.registerBasicFormats();
    const std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(source));
    if (!reader || reader->sampleRate < 8000 || reader->sampleRate > 96000
        || reader->numChannels < 1 || reader->numChannels > 2
        || !std::isfinite(reader->sampleRate) || std::floor(reader->sampleRate) != reader->sampleRate)
        fail(juce::String::fromUTF8("Choose a readable mono or stereo WAV or FLAC at 8–96 kHz."));
    const auto first = std::llround(offset * reader->sampleRate);
    const auto end = std::llround((offset + duration) * reader->sampleRate);
    if (end <= first || end > reader->lengthInSamples) fail("The take exceeds its recording.");
    const auto digest = juce::SHA256(source).toHexString();
    if (source.getSize() != bytes || source.getLastModificationTime() != modified)
        fail("The recording changed during inspection.");
    auto reply = object();
    put(reply, "success", true);
    put(reply, "sourceSha256", digest);
    put(reply, "sourceSampleRate", reader->sampleRate);
    put(reply, "sourceStartFrame", static_cast<juce::int64>(first));
    put(reply, "sourceFrameCount", static_cast<juce::int64>(end - first));
    return reply;
}

juce::var alignDialogueWords(const juce::var& options, const juce::File& workspace, const std::atomic<bool>& cancelled)
{
    const auto language = options["language"].toString();
    const bool multilingual = multilingualAlignment(language);
    if (language.isEmpty() || !asrReady(multilingual)) fail("Open AI Tools Setup and install Whisper for the selected language before aligning words.");
    const auto source = alignmentSource(options["filePath"]);
    const auto offset = number(options["offset"], 0, 86400), duration = number(options["duration"], .5, 20);
    const auto script = text(options["text"], 400), expectedHash = options["expectedSha256"].toString();
    if (options.hasProperty("allowPartial") && !options["allowPartial"].isBool())
        fail("Choose a valid word-review mode.");
    const bool allowPartial = static_cast<bool>(options["allowPartial"]);
    if (script != options["text"].toString()
        || (expectedHash.isNotEmpty() && (expectedHash.length()!=64 || !expectedHash.containsOnly("0123456789abcdef"))))
        fail("Select a saved speech cue and a valid retained take.");
    auto input = object();
    put(input,"text",script); put(input,"language",language); put(input,"filePath",source.getFullPathName());
    put(input,"offset",offset); put(input,"duration",duration); put(input,"expectedSha256",expectedHash);
    if (allowPartial) put(input, "allowPartial", true);
    const auto request=workspace.getChildFile("alignment-input.json"), report=workspace.getChildFile("alignment-result.json");
    if (!ProjectFileStore::saveJsonDocument(request, juce::JSON::toString(input))) fail("Could not prepare the local alignment request.");
    const juce::StringArray args { runtime().getChildFile(environmentPython).getFullPathName(), "-I", "-B",
        assets().getChildFile("dialogue_alignment.py").getFullPathName(), "--root",runtime().getFullPathName(),
        "--request",request.getFullPathName(),"--result",report.getFullPathName() };
    const auto result = worker(args,report,cancelled,120000,65536);
    if (cancelled.load()) fail("Word alignment cancelled.");
    const bool partial = result.hasProperty("partial");
    if ((partial && (!allowPartial || !result["partial"].isBool() || !static_cast<bool>(result["partial"])))
        || result["algorithm"].toString() != (multilingual ? "whisper-tiny-multilingual-cross-attention-dtw-v1" : "whisper-tiny-en-cross-attention-dtw-v1")
        || (result.hasProperty("transcriptVerification") && (!multilingual || result["transcriptVerification"].toString() != "independent-beam-4"))
        || result["modelRevision"].toString() != (multilingual ? "169d4a4341b33bc18d8881c4b69c2e104e1cc0af" : "87c7102498dcde7456f24cfd30239ca606ed9063") || result["language"].toString() != language
        || result["text"].toString() != script || static_cast<double>(result["offset"]) != offset
        || static_cast<double>(result["duration"]) != duration || !result["words"].isArray() || result["words"].size()<1 || result["words"].size()>64
        || (expectedHash.isNotEmpty() && result["sourceSha256"].toString() != expectedHash))
        fail("The alignment result belongs to a different source, script or model.");
    const auto sr = number(result["sourceSampleRate"],8000,96000);
    const auto first = std::llround(offset * sr), end = std::llround((offset + duration) * sr);
    if (sr != std::floor(sr) || number(result["sourceStartFrame"], 0, 86400.0 * sr) != static_cast<double>(first)
        || number(result["sourceFrameCount"], 1, 20.0 * sr + 1) != static_cast<double>(end - first))
        fail("Invalid alignment sample window.");
    double previous = -1;
    for (const auto& item : *result["words"].getArray())
    {
        if (!item.isObject() || !item["word"].isString() || item["word"].toString().isEmpty() || item["word"].toString().length()>400)
            fail("Invalid alignment word.");
        if (partial && !item.hasProperty("at") && !item.hasProperty("confidence")) continue;
        const auto at=number(item["at"],0,duration);
        if(at<=previous || at>=duration)
            fail("Word boundaries could not be separated.");
        number(item["confidence"],0,1);
        previous=at;
    }
    auto verification=object(); put(verification,"filePath",source.getFullPathName()); put(verification,"sourceSha256",result["sourceSha256"]);
    verifyAlignmentSource(verification);
    if (cancelled.load()) fail("Word alignment cancelled.");
    return result;
}

juce::var draftPictureDialogue(const juce::var& options, const juce::File& workspace, const std::atomic<bool>& cancelled)
{
    const auto language = options["language"].toString();
    if (!juce::StringArray{"en","es","de"}.contains(language) || !asrReady(language != "en"))
        fail("Open AI Tools Setup and install Whisper for the selected language before transcribing video.");
    const auto source = alignmentSource(options["filePath"], true);
    const auto bytes = source.getSize();
    const auto modified = source.getLastModificationTime();
    const auto mode = options["channelMode"].toString();
    if (mode != "mix" && mode != "microphones") fail("Choose mixed audio or isolated microphones.");
    const auto duration = number(options["duration"], 0.25, 300);
    auto input = object();
    put(input,"filePath",source.getFullPathName()); put(input,"offset",number(options["offset"],0,86400));
    put(input,"duration",duration); put(input,"language",language); put(input,"channelMode",mode);
    const auto request = workspace.getChildFile("picture-input.json"), reply = workspace.getChildFile("picture-result.json");
    if (!ProjectFileStore::saveJsonDocument(request,juce::JSON::toString(input))) fail("Could not prepare transcription.");
    const juce::StringArray args {runtime().getChildFile(environmentPython).getFullPathName(), "-I", "-B",
        assets().getChildFile("picture_dialogue.py").getFullPathName(), "--root",runtime().getFullPathName(),
        "--request",request.getFullPathName(),"--result",reply.getFullPathName()};
    auto response = worker(args,reply,cancelled,10*60*1000,2*1024*1024);
    if (cancelled.load() || !source.existsAsFile() || source.getSize()!=bytes || source.getLastModificationTime()!=modified)
        fail("Transcription stopped or the picture audio changed.");
    auto* rows = response["rows"].getArray();
    if (!rows || rows->size()>256 || response["language"].toString()!=language ||
        response["modelRevision"].toString() != (language=="en"?"87c7102498dcde7456f24cfd30239ca606ed9063":"169d4a4341b33bc18d8881c4b69c2e104e1cc0af"))
        fail("Invalid picture transcription result.");
    for (const auto& row : *rows) {
        const auto channel=row["channel"].toString();
        if (number(row["end"],0,duration)<=number(row["start"],0,duration) || text(row["text"],1000).isEmpty()
            || (mode=="mix" ? channel!="mix" : channel!="left" && channel!="right")) fail("Invalid picture dialogue segment.");
    }
    put(response,"sourceBytes",bytes); put(response,"sourceModified",modified.toMilliseconds());
    return response;
}

juce::var runTranscription(const juce::String& mode, const juce::var& options,
                          const juce::File& workspace, const std::atomic<bool>& cancelled)
{
    if (!cloneSupported || !ready()) fail("Set up Qwen3-TTS in AI Tools Setup first. Whisper uses its shared speech runtime.");
    VoiceRuntimeLock runtimeLock("OpenStudio-voice-runtime");
    if (!runtimeLock.enter(0)) fail("A local speech setup/generation task is already running.");
    const juce::ScopeGuard releaseRuntime { [&] { runtimeLock.exit(); } };
    if(mode=="pictureDialogueDraft") return draftPictureDialogue(options,workspace,cancelled);
    if(mode=="dialogueAlignWords") return alignDialogueWords(options,workspace,cancelled);
    auto args = juce::StringArray { runtime().getChildFile(environmentPython).getFullPathName(), "-I", "-B",
        assets().getChildFile("reference_asr.py").getFullPathName(), "--root", runtime().getFullPathName(),
        "--result", workspace.getChildFile("asr-result.json").getFullPathName() };
    const auto report = workspace.getChildFile("asr-result.json");
    if (mode == "speechCloneAsrSetup")
    {
        if (!options["confirmed"].isBool() || !static_cast<bool>(options["confirmed"])) fail("Confirm the optional transcription model download explicitly.");
        if (multilingualAlignment(options["language"].toString())) args.add("--multilingual-alignment");
        args.add("--setup"); return worker(args, report, cancelled, 10 * 60 * 1000);
    }
    if (mode != "speechCloneTranscribe" || !asrReady()) fail("Open AI Tools Setup and install Whisper for English before transcribing a reference.");
    const auto id = identity(options["referenceId"]);
    const auto vault = base().getChildFile("references");
    VoiceRuntimeLock lock("OpenStudio-voice-reference-" + id);
    if (!lock.enter(0)) fail("This reference is being edited or used. Try again after that task finishes.");
    const juce::ScopeGuard unlock { [&] { lock.exit(); } };
    const auto ref = readReference(vault, id), captured = publicReference(ref);
    expectTranscript(ref, options);
    const auto language = options.getProperty("language",ref["transcript"].getProperty("language","en")).toString();
    if (language!="en") fail("Automatic reference transcription currently supports English. Enter the exact Hindi or Bengali words manually.");
    if (ref["sha256"] != options["referenceHash"]) fail("The reference changed before transcription.");
    auto request = object(); put(request, "reference", captured);
   #if JUCE_WINDOWS
    const auto input = workspace.getChildFile("asr-input.json");
    if (!ProjectFileStore::saveJsonDocument(input, juce::JSON::toString(request))) fail("The reference transcription request could not be prepared.");
    args.addArray({ "--request", input.getFullPathName(), "--reference", referenceFile(vault, id).getFullPathName() });
    const auto envelope = worker(args, report, cancelled, 120000, 65536)["draftEnvelope"].toString();
   #else
    put(request, "record", ref);
    juce::String words;
    privateSpeechWorker(args, report, request, cancelled, 120000, &words);
    auto draft = object();
    put(draft, "version", 1); put(draft, "model", asrModelId);
    put(draft, "reference", captured); put(draft, "transcriptText", words);
    const auto json = juce::JSON::toString(draft, true);
    juce::MemoryBlock decoded(json.toRawUTF8(), json.getNumBytesAsUTF8());
    const juce::ScopeGuard erase{[&] { decoded.fillWith(0); }};
    const auto encrypted = crypt(decoded, true);
    const auto envelope = juce::Base64::toBase64(encrypted.getData(), encrypted.getSize());
   #endif
    if (cancelled.load()) fail("Reference transcription cancelled.");
    if (envelope.isEmpty() || envelope.length() > 60000
        || juce::JSON::toString(publicReference(readReference(vault, id))) != juce::JSON::toString(captured)) fail("The reference transcription result is invalid or stale.");
    auto response = object(); put(response, "success", true); put(response, "draftEnvelope", envelope);
    return response; // Only ciphertext enters the shared job/status history.
}
