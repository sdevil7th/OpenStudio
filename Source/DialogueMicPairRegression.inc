void checkDialogueMicrophones(const juce::File& temp, const std::function<void(const char*, bool)>& check)
{
    constexpr int rate = 16000;
    const auto root = temp.getChildFile("microphone-projects");
    const auto id = juce::Uuid().toDashedString();
    auto input = object(); put(input, "projectId", id); put(input, "takeOffset", .125); put(input, "takeDuration", 1.75);
    auto left = object(), right = object();
    put(left, "channel", 0); put(left, "offset", .375); put(left, "duration", 1.0);
    put(right, "channel", 1); put(right, "offset", .75); put(right, "duration", 1.0);
    put(input, "windows", juce::var(juce::Array<juce::var>{right, left}));
    const auto source = temp.getChildFile("microphone-input.wav"); put(input, "filePath", source.getFullPathName());
    auto fixture = [&](int channels, bool independent, double otherGain)
    {
        juce::AudioBuffer<float> data(channels, 2 * rate);
        for (int c = 0; c < channels; ++c)
            for (int i = 0; i < data.getNumSamples(); ++i)
                data.setSample(c, i, static_cast<float>(.3 * (c == 0 ? 1.0 : otherGain)
                    * std::sin(i * (c == 1 && independent ? .043 : .127))));
        source.deleteFile();
        std::unique_ptr<juce::OutputStream> stream = source.createOutputStream();
        juce::WavAudioFormat wav;
        auto writer = wav.createWriterFor(stream, juce::AudioFormatWriterOptions().withSampleRate(rate)
            .withNumChannels(channels).withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
        if (!writer || !writer->writeFromAudioSampleBuffer(data, 0, data.getNumSamples())) fail("Could not write stereo test fixture.");
        return data;
    };
    const std::atomic<bool> active{false}, cancelled{true};
    auto run = [&](const juce::var& request, const std::atomic<bool>& stopped) {
        const auto job = temp.getChildFile(juce::Uuid().toString());
        if (job.createDirectory().failed()) fail("Could not stage microphone test.");
        return splitDialogueMicrophones(request, job, stopped, root);
    };
    auto refuses = [&](const juce::var& request, const std::atomic<bool>& stopped, const char* reason) {
        try { run(request, stopped); } catch (const std::exception& e) { return juce::String::fromUTF8(e.what()).containsIgnoreCase(reason); }
        return false;
    };
    fixture(1, false, 1);
    check("dialogue_microphones_refuse_mono_source", refuses(input, active, "two-channel"));
    fixture(2, false, 1);
    check("dialogue_microphones_refuse_dual_mono", refuses(input, active, "same signal"));
    fixture(2, false, -.25);
    check("dialogue_microphones_refuse_inverted_scaled_dual_mono", refuses(input, active, "same signal"));
    fixture(2, true, .0001);
    check("dialogue_microphones_refuse_quiet_channel", refuses(input, active, "audible signal"));
    const auto reference = fixture(2, true, 1);
    auto wrongHash = input.clone(); put(wrongHash, "expectedSha256", juce::String::repeatedString("a",64));
    check("dialogue_microphones_verify_original_identity", refuses(wrongHash, active, "changed"));
    auto outside = input.clone(); put(outside, "takeDuration", .75);
    check("dialogue_microphones_preserve_retained_window", refuses(outside, active, "fit inside"));
    auto tiny = input.clone(); auto shortOverlap = right.clone(); put(shortOverlap, "offset", 1.37); put(shortOverlap, "duration", .5);
    put(tiny, "windows", juce::var(juce::Array<juce::var>{left, shortOverlap}));
    check("dialogue_microphones_require_shared_signal_window", refuses(tiny, active, "20 ms"));
    check("dialogue_microphones_honour_cancel_before_publication", refuses(input, cancelled, "cancelled")
        && root.getChildFile(id).findChildFiles(juce::File::findDirectories, false).isEmpty());
    const auto sourceHash = juce::SHA256(source).toHexString();
    const auto stems = run(input, active)["stems"];
    juce::AudioFormatManager formats; formats.registerBasicFormats();
    bool exact = stems.size() == 2;
    for (int c = 0; c < 2 && exact; ++c)
    {
        const auto& stem = stems[c];
        const juce::File mono(stem["filePath"].toString());
        std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(mono));
        const int offset = c == 0 ? 6000 : 12000;
        juce::AudioBuffer<float> actual(1, rate);
        exact = reader && reader->numChannels == 1 && reader->lengthInSamples == rate && reader->read(&actual,0,rate,0,true,false)
            && static_cast<int>(stem["sourceStartFrame"]) == offset && static_cast<int>(stem["sourceFrameCount"]) == rate
            && juce::SHA256(mono).toHexString() == stem["monoSha256"].toString()
            && std::equal(actual.getReadPointer(0), actual.getReadPointer(0) + rate, reference.getReadPointer(c) + offset);
    }
    check("dialogue_microphones_exact_independent_cue_frames_and_fingerprints", exact && juce::SHA256(source).toHexString() == sourceHash);
    const auto repeated = run(input, active);
    check("dialogue_microphones_repeat_reuses_both_content_addressed_files", juce::JSON::toString(stems) == juce::JSON::toString(repeated["stems"])
        && root.getChildFile(id).findChildFiles(juce::File::findDirectories, false).size() == 1);
    const juce::File edited(stems[0]["filePath"].toString());
    {
        auto stream = edited.createOutputStream();
        if (!stream || !stream->setPosition(0) || !stream->write("edited", 6) || stream->truncate().failed())
            fail("Could not modify the owned microphone test output.");
        stream->flush();
    }
    if (edited.getSize() != 6 || edited.loadFileAsString() != "edited") fail("The microphone fixture did not change on disk.");
    juce::String refusal;
    try { run(input, active); }
    catch (const std::exception& e) { refusal = juce::String::fromUTF8(e.what()); }
    if (!refusal.containsIgnoreCase("no recording was overwritten"))
        fail("Unexpected result for modified microphone output: " + (refusal.isEmpty() ? juce::String("accepted") : refusal));
    check("dialogue_microphones_never_overwrite_a_modified_mono_take", edited.loadFileAsString() == "edited");
}
