// Control worker. Extract an explicitly assigned microphone channel for each
// cue. The retained stereo recording and its sibling files are never written.
double micTime(const juce::var& value, double minimum, double maximum)
{
    if (!(value.isDouble() || value.isInt() || value.isInt64()))
        fail("A microphone cue needs a numeric source window.");
    const auto time = static_cast<double>(value);
    if (!std::isfinite(time) || time < minimum || time > maximum)
        fail("The microphone cue exceeds the supported source window.");
    return time;
}

juce::var splitDialogueMicrophones(const juce::var& options, const juce::File& workspace,
                                   const std::atomic<bool>& cancelled, juce::File root = {})
{
    const auto source = media(options);
    const auto path = source.getFullPathName();
    if (path.startsWith("\\\\") || path.startsWith("//") || !source.hasFileExtension("wav;flac")
        || source.getSize() <= 0 || source.getSize() > 128LL * 1024 * 1024)
        fail("Choose a local stereo WAV or FLAC up to 128 MiB.");
    const auto originalHash = linkedMediaDigest(source, cancelled);
    if (options.hasProperty("expectedSha256") && options["expectedSha256"].toString() != originalHash)
        fail("The original microphone recording changed.");

    juce::AudioFormatManager formats;
    formats.registerBasicFormats();
    std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(source));
    if (!reader || reader->numChannels != 2 || !std::isfinite(reader->sampleRate) || reader->sampleRate < 8000
        || reader->sampleRate > 96000 || std::floor(reader->sampleRate) != reader->sampleRate)
        fail(juce::String::fromUTF8("Choose a two-channel microphone recording at 8–96 kHz."));
    const auto rate = reader->sampleRate;
    // A half-open source interval owns the samples whose instants lie inside it.
    const auto boundary = [rate](double t) { return static_cast<juce::int64>(std::ceil(t * rate - 1.0e-7)); };
    const auto offset = micTime(options["takeOffset"], 0, 86400);
    const auto duration = micTime(options["takeDuration"], .5, 86400);
    const juce::Range<juce::int64> retained(boundary(offset), boundary(offset + duration));
    const auto* requested = options["windows"].getArray();
    if (requested == nullptr || requested->size() != 2 || retained.getEnd() > reader->lengthInSamples)
        fail("The selected microphone take no longer fits its file.");
    std::array<juce::Range<juce::int64>, 2> windows;
    for (const auto& item : *requested)
    {
        const double chosen = micTime(item["channel"], 0, 1);
        const int channel = static_cast<int>(chosen);
        if (chosen != channel || !windows[static_cast<size_t>(channel)].isEmpty())
            fail("Assign one cue to each microphone channel.");
        const double start = micTime(item["offset"], 0, 86400), length = micTime(item["duration"], .5, 20);
        const juce::Range<juce::int64> window(boundary(start), boundary(start + length));
        if (!retained.contains(window)) fail("Both complete cue windows must fit inside the selected stereo take.");
        windows[static_cast<size_t>(channel)] = window;
    }
    const auto overlap = windows[0].getIntersectionWith(windows[1]);
    if (overlap.getLength() < static_cast<int>(std::ceil(rate * .020)))
        fail("Use cues with at least 20 ms of shared microphone time.");

    const auto key = originalHash + "-v1-" + juce::String(windows[0].getStart()) + "-" + juce::String(windows[0].getLength())
        + "-" + juce::String(windows[1].getStart()) + "-" + juce::String(windows[1].getLength());
    if (root == juce::File()) root = juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory)
        .getChildFile("OpenStudio/DialogueMicrophones");
    const auto projectRoot = root.getChildFile(identity(options["projectId"]));
    const auto destination = projectRoot.getChildFile(key), stage = workspace.getChildFile("microphones");
    if (projectRoot.isSymbolicLink() || projectRoot.getParentDirectory().isSymbolicLink()
        || projectRoot.createDirectory().failed() || stage.exists() || stage.createDirectory().failed())
        fail("Cannot prepare the project's microphone takes.");
    // SessionExchange owns and removes this private job workspace, including failed/cancelled stages.
    const std::array<juce::String,2> names { "left.wav", "right.wav" };
    std::array<std::unique_ptr<juce::AudioFormatWriter>, 2> writers;
    juce::WavAudioFormat wav;
    for (size_t c = 0; c < 2; ++c)
    {
        std::unique_ptr<juce::OutputStream> stream = stage.getChildFile(names[c]).createOutputStream();
        if (stream)
            writers[c] = wav.createWriterFor(stream, juce::AudioFormatWriterOptions().withSampleRate(rate)
                .withNumChannels(1).withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
        if (!writers[c]) fail("Cannot write a mono microphone take.");
    }

    constexpr int blockSize = 8192;
    juce::AudioBuffer<float> buffer(2, blockSize);
    const auto region = windows[0].getUnionWith(windows[1]);
    double sum[2]{}, squares[2]{}, cross = 0.0;
    for (auto frame = region.getStart(); frame < region.getEnd();)
    {
        if (cancelled.load()) fail("Microphone preparation cancelled.");
        const auto count = static_cast<int>(std::min<juce::int64>(blockSize, region.getEnd() - frame));
        if (!reader->read(&buffer, 0, count, frame, true, true)) fail("The microphone recording could not be decoded.");
        const juce::Range<juce::int64> chunk(frame, frame + count);
        for (size_t c = 0; c < 2; ++c)
        {
            const auto part = windows[c].getIntersectionWith(chunk);
            if (part.isEmpty()) continue;
            const auto length = static_cast<int>(part.getLength());
            float* samples = buffer.getWritePointer(static_cast<int>(c), static_cast<int>(part.getStart() - frame));
            if (!std::all_of(samples, samples + length, [](float sample) { return std::isfinite(sample); }))
                fail("The microphone recording contains invalid samples.");
            juce::AudioBuffer<float> mono(&samples, 1, length);
            if (!writers[c]->writeFromAudioSampleBuffer(mono, 0, length)) fail("A mono microphone write failed.");
        }
        const auto common = overlap.getIntersectionWith(chunk);
        for (auto sample = common.getStart(); sample < common.getEnd(); ++sample)
        {
            const auto i = static_cast<int>(sample - frame);
            const double l = buffer.getSample(0, i), r = buffer.getSample(1, i);
            sum[0] += l; sum[1] += r; squares[0] += l*l; squares[1] += r*r; cross += l*r;
        }
        frame += count;
    }
    for (auto& writer : writers) writer.reset();
    const double n = static_cast<double>(overlap.getLength());
    const double left = squares[0] - sum[0]*sum[0]/n, right = squares[1] - sum[1]*sum[1]/n;
    if (std::min(left, right) <= n * 1e-6)
        fail("Both microphones need audible signal during the overlapping part of these cues.");
    const double covariance = cross - sum[0]*sum[1]/n;
    if (covariance*covariance >= (1.0-1e-6)*left*right)
        fail("These channels contain the same signal. Choose separate microphone channels.");
    if (linkedMediaDigest(source, cancelled) != originalHash) fail("The stereo recording changed while extracting its microphones.");

    juce::Array<juce::var> stems;
    for (size_t c = 0; c < 2; ++c)
    {
        const auto file = stage.getChildFile(names[c]);
        std::unique_ptr<juce::AudioFormatReader> check(formats.createReaderFor(file));
        if (!check || check->lengthInSamples != windows[c].getLength() || check->sampleRate != rate || check->numChannels != 1)
            fail("The mono take did not finish at the expected length.");
        auto info = object();
        put(info, "channel", static_cast<int>(c)); put(info, "sourceStartFrame", windows[c].getStart());
        put(info, "sourceFrameCount", windows[c].getLength()); put(info, "monoSha256", linkedMediaDigest(file, cancelled));
        put(info, "filePath", destination.getChildFile(names[c]).getFullPathName()); stems.add(info);
    }
    if (cancelled.load()) fail("Microphone preparation cancelled.");
    if (!publishDirectoryNoReplace(stage, destination))
    {
        // Concurrent/repeated preparations can share identical, fully published files.
        if (destination.isSymbolicLink() || !destination.isDirectory()) fail("Could not publish both microphone files.");
        for (size_t c = 0; c < 2; ++c)
            if (linkedMediaDigest(destination.getChildFile(names[c]), cancelled) != stems[static_cast<int>(c)]["monoSha256"].toString())
                fail("An existing extracted microphone file changed. No recording was overwritten.");
    }
    auto reply = object();
    put(reply, "success", true); put(reply, "published", true); put(reply, "sourceSha256", originalHash);
    put(reply, "sampleRate", static_cast<int>(rate)); put(reply, "stems", stems); return reply;
}
