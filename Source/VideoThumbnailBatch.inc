// Adjacent timeline endpoints share the demux, picture decode and display transform.
// Each branch keeps the absolute presentation-time rule and a standalone JPEG encoder.
juce::var videoThumbnailBatch(const juce::var& options, const std::atomic<bool>& cancelled)
{
    if (cancelled.load()) fail("Video thumbnail request retired.");
    const auto* times = options["times"].getArray();
    if (times == nullptr || times->size() < 1 || times->size() > 8)
        fail("Choose one to eight nearby picture frames.");
    std::set<double> ordered;
    for (const auto& value : *times)
    {
        const auto time = static_cast<double>(value);
        if (!(value.isDouble() || value.isInt() || value.isInt64()) || !std::isfinite(time)
            || time < 0 || time > 86400 || !ordered.insert(time).second)
            fail("Invalid or duplicate thumbnail timestamp.");
    }
    if (*ordered.rbegin() - *ordered.begin() > 4.000000001)
        fail("Timeline thumbnail batch spans more than four seconds.");

    const auto file = media(options);
    const auto matches = [&] { return file.getSize() == static_cast<juce::int64>(options["sourceBytes"])
        && file.getLastModificationTime().toMilliseconds() == static_cast<juce::int64>(options["sourceModified"]); };
    if (!matches()) fail("Linked video changed. Relink the source before previewing it.");
    const auto streamVar = options["stream"];
    const int stream = static_cast<int>(streamVar);
    if (!(streamVar.isInt() || streamVar.isInt64() || streamVar.isDouble()) || stream < 0 || stream > 1024
        || static_cast<double>(streamVar) != stream) fail("Invalid video stream.");
    const auto ffmpeg = OpenStudioFFmpeg::findExecutable();
    if (!ffmpeg.existsAsFile()) fail("The video runtime is unavailable.");

    juce::StringArray args { ffmpeg.getFullPathName(), "-hide_banner", "-nostdin", "-v", "error", "-n",
                             "-threads", "2", "-filter_complex_threads", "1" };
    addSampledVideoInput(args, file, stream, *ordered.begin(), false);
    const auto geometry = linkedDisplayGeometry(file, stream, cancelled);
    juce::String graph = "[0:" + juce::String(stream) + "]" + geometry.filters()
        + geometry.previewScale("160:90:force_original_aspect_ratio=decrease", true) + ",split=" + juce::String(times->size());
    for (int i = 0; i < times->size(); ++i) graph += "[s" + juce::String(i) + "]";
    for (int i = 0; i < times->size(); ++i)
        graph += ";[s" + juce::String(i) + "]" + videoSamplingFilter(static_cast<double>((*times)[i]), "1000", true)
            + ",trim=end_frame=1[f" + juce::String(i) + "]";
    args.addArray({"-filter_complex",graph});
    juce::OwnedArray<juce::TemporaryFile> images;
    for (int i = 0; i < times->size(); ++i)
    {
        auto* image = images.add(new juce::TemporaryFile(".jpg"));
        args.addArray({"-map","[f"+juce::String(i)+"]","-frames:v","1","-threads","1","-c:v","mjpeg",
                       "-f","image2","-update","1",image->getFile().getFullPathName()});
    }
    if (cancelled.load()) fail("Video thumbnail request retired.");
    const auto encoded = process(args, cancelled, 65536, 30);
    if (encoded.exit != 0) fail("The selected picture frames could not be decoded.");
    if (!matches()) fail("Linked video changed during thumbnail decoding.");
    juce::Array<juce::var> frames;
    for (int i = 0; i < images.size(); ++i)
    {
        if (cancelled.load()) fail("Video thumbnail request retired.");
        const auto& source = images[i]->getFile();
        juce::MemoryBlock data;
        if (source.getSize() < 4 || source.getSize() > 94 * 1024 || !source.loadFileAsData(data))
            fail("The decoder returned an incomplete thumbnail.");
        const auto* bytes = static_cast<const uint8_t*>(data.getData());
        if (bytes[0] != 0xff || bytes[1] != 0xd8) fail("Invalid thumbnail image.");
        auto frame = object();
        put(frame,"time",(*times)[i]);
        put(frame,"image","data:image/jpeg;base64," + juce::Base64::toBase64(bytes,data.getSize()));
        frames.add(frame);
    }
    auto result = object();
    put(result,"success",true);
    put(result,"frames",frames);
    return result;
}
