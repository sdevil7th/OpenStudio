// Only the two hash-verified result files for this project may be combined.
// The caller has listened to and confirmed sample boundaries. Never infer them from text.
juce::var repairAt(const juce::File& root, const juce::var& options, const std::atomic<bool>& cancelled)
{
    const auto inspect = [&](const char* key, const char* hash) {
        auto query = options.clone();
        put(query, "requestId", identity(options[key]));
        const auto folder = jobFolder(root, query);
        auto job = reconcile(folder, read(folder, identity(query["projectId"])), true);
        if (!job["narration"].isObject() || !options[hash].isString() || job["sha256"] != options[hash])
            fail("The narration changed. Review it again.");
        return job;
    };
    const auto source = inspect("sourceRequestId", "sourceSha256");
    const auto patch = inspect("replacementId", "replacementSha256");
    if (source["requestId"] == patch["requestId"] || patch.hasProperty("repair")
        || source["narration"]["paragraphId"] != patch["narration"]["paragraphId"]
        || source["clone"]["sha256"] != patch["clone"]["sha256"]
        || source["clone"]["transcript"]["sha256"] != patch["clone"]["transcript"]["sha256"])
        fail("Use a new sentence from the same paragraph and reference.");
    for (const auto* key : {"provider", "voiceId", "language", "rate", "pitch", "modelRevision", "sampleRate", "channels"})
        if (source[key] != patch[key]) fail("The sentence must use the same voice, language and audio format.");

    const auto prefix = options["prefix"].toString(), suffix = options["suffix"].toString();
    const auto old = source["text"].toString(), text = prefix + patch["text"].toString() + suffix;
    if (!options["prefix"].isString() || !options["suffix"].isString()
        || !old.startsWith(prefix) || !old.endsWith(suffix) || prefix.length()+suffix.length() >= old.length()
        || text.length() > SpeechCloneProvider::textLimit(source["provider"].toString())
        || source.hasProperty("script") || patch.hasProperty("script"))
        fail("Use a plain sentence from the original script. Regenerate the paragraph for pronunciation overrides.");

    const auto sample = [&](const char* key) -> int {
        const auto n = options[key];
        const double v = static_cast<double>(n);
        if (!(n.isInt() || n.isInt64() || n.isDouble()) || !std::isfinite(v) || v < 0 || v > 48000*60 || v != std::floor(v))
            fail("Invalid sentence boundary.");
        return static_cast<int>(v);
    };
    const int first = sample("firstSample"), last = sample("lastSample");
    const auto rate = static_cast<double>(source["sampleRate"]);
    const auto length = static_cast<int>(std::llround(rate * static_cast<double>(source["duration"])));
    const auto inserted = static_cast<int>(std::llround(rate * static_cast<double>(patch["duration"])));
    if (first >= last || last > length || (first == 0) != prefix.isEmpty() || (last == length) != suffix.isEmpty()
        || length - (last - first) + inserted > rate * 60)
        fail("Choose the start and end of just this sentence.");
    return publishDerivedSpeech(root, options, source, cancelled, [&](auto& job) {
        for (const auto* key : {"seed", "gainDb", "peak4x"}) job.getDynamicObject()->removeProperty(key);
        auto repair = object();
        for (const auto* key : {"sourceRequestId","sourceSha256","replacementId","replacementSha256","firstSample","lastSample"})
            put(repair, key, options[key]);
        put(repair, "insertedSamples", inserted);
        put(job, "repair", repair);
        put(job, "text", text);
    }, [&](const juce::File& output) {
        juce::WavAudioFormat wav;
        const auto open = [&](const juce::var& job, int expected) {
            auto file = juce::File(job["filePath"].toString()).createInputStream();
            if (!file) fail("Cannot open the selected take.");
            std::unique_ptr<juce::AudioFormatReader> r(wav.createReaderFor(file.release(), true));
            if (!r || r->lengthInSamples != expected || r->sampleRate != rate
                || static_cast<int>(r->numChannels) != static_cast<int>(job["channels"]))
                fail("The selected take changed.");
            return r;
        };
        auto original = open(source, length), replacement = open(patch, inserted);
        auto stream = output.createOutputStream();
        if (!stream) fail("Cannot stage the new reading.");
        auto* raw = stream.get();
        std::unique_ptr<juce::OutputStream> out = std::move(stream);
        auto writer = wav.createWriterFor(out, juce::AudioFormatWriterOptions().withSampleRate(rate)
            .withNumChannels(static_cast<int>(original->numChannels)).withBitsPerSample(32));
        if (!writer) fail("No WAV writer is available.");
        const auto append = [&](juce::AudioFormatReader& src, int start, int count) {
            if (cancelled.load()) fail("Sentence replacement cancelled.");
            if (count && !writer->writeFromAudioReader(src, start, count)) fail("Could not copy speech samples.");
        };
        append(*original, 0, first);
        append(*replacement, 0, inserted);
        append(*original, last, length-last);
        if (!writer->flush() || raw->getStatus().failed()) fail("Could not save the new reading.");
        writer.reset();
        for (const auto& item : {source, patch})
            if (juce::SHA256(juce::File(item["filePath"].toString())).toHexString() != item["sha256"].toString())
                fail("A take changed during sentence replacement.");
        return (length - (last-first) + inserted) / rate;
    });
}
