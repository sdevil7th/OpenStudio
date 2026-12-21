// Included in ProductionTools' control-worker implementation. No audio callback work.
juce::File videoProbeExecutable(const juce::File& ffmpeg) {
#if JUCE_WINDOWS
    const juce::String name("ffprobe.exe"), separator(";");
#else
    const juce::String name("ffprobe"), separator(":");
#endif
    const auto sibling = ffmpeg.getSiblingFile(name);
    if (sibling.existsAsFile()) return sibling;
    for (const auto& path : juce::StringArray::fromTokens(juce::SystemStats::getEnvironmentVariable("PATH", {}), separator, "\"")) {
        if (path.trim().isEmpty()) continue;
        const auto candidate = juce::File(path.trim().unquoted()).getChildFile(name);
        if (candidate.existsAsFile()) return candidate;
    }
    fail("Linked video import needs FFprobe beside FFmpeg or on PATH. The older bundled runtime contains FFmpeg only. Install a compatible FFprobe or repair the video runtime; no partial track was created.");
}
double videoNumber(const juce::var& value, const char* name) {
    const auto s = value.toString();
    if (s.isEmpty() || s == "N/A") fail(juce::String("Missing video metadata: ") + name);
    size_t end = 0; double result = 0;
    try { result = std::stod(s.toStdString(), &end); } catch (...) { fail(juce::String("Invalid video metadata: ") + name); }
    if (end != static_cast<size_t>(s.length()) || !std::isfinite(result)) fail(juce::String("Invalid video metadata: ") + name);
    return result;
}
juce::var videoRational(const juce::var& value) {
    const auto parts = juce::StringArray::fromTokens(value.toString(), "/", "");
    if (parts.size() != 2) fail("Video frame rate/time base is unavailable.");
    const double n = videoNumber(parts[0], "numerator"), d = videoNumber(parts[1], "denominator");
    if (n < 1 || d < 1 || n > 1000000000 || d > 1000000000 || std::floor(n) != n || std::floor(d) != d) fail("Invalid video rational time base.");
    auto r = object(); put(r,"numerator", static_cast<int>(n)); put(r,"denominator",static_cast<int>(d)); return r;
}
#include "VideoDisplayGeometry.inc"
juce::var importLinkedVideo(const juce::var& options, const std::atomic<bool>& cancelled, juce::File root = {}) {
    const auto source = media(options), ffmpeg = OpenStudioFFmpeg::findExecutable();
    const auto bytes = source.getSize(), modified = source.getLastModificationTime().toMilliseconds();
    if (source.isSymbolicLink() || bytes < 1 || bytes > juce::int64(8) * 1024 * 1024 * 1024) fail("Choose a local video file of at most 8 GiB.");
    const auto hash = linkedMediaDigest(source,cancelled);
    if (source.getSize() != bytes || source.getLastModificationTime().toMilliseconds() != modified)
        fail("The source changed during verification. Select it again.");
    if (options.hasProperty("expectedSha256") && options["expectedSha256"].toString() != hash)
        fail("This file differs from the saved content. Choose the original copy or explicitly replace footage in Video & Export.");
    if (options["identifyOnly"].isBool() && static_cast<bool>(options["identifyOnly"])) {
        auto result=object(); put(result,"success",true); put(result,"sourceSha256",hash);
        put(result,"sourceBytes",bytes); put(result,"sourceModified",modified); put(result,"filePath",source.getFullPathName());
        return result;
    }
    if (!ffmpeg.existsAsFile()) fail("FFmpeg is unavailable.");
    const auto probe = videoProbeExecutable(ffmpeg);
    // The owned process combines stdout and stderr on Windows. FFprobe can
    // emit a recoverable demux diagnostic with a valid JSON result and exit 0.
    // Keep its structured output clean and check both exit status and schema.
    const auto inspected = process({probe.getFullPathName(),"-v","quiet","-protocol_whitelist","file,pipe","-show_streams","-show_format","-of","json",source.getFullPathName()},cancelled,1024*1024,30);
    const auto document = juce::JSON::parse(inspected.output.toString());
    if (inspected.exit != 0 || !document["streams"].isArray()) fail("FFprobe could not inspect this video.");
    juce::var video, audio;
    for (const auto& stream : *document["streams"].getArray()) {
        if (video.isVoid() && stream["codec_type"].toString() == "video" && !static_cast<bool>(stream["disposition"]["attached_pic"])) video=stream;
        if (audio.isVoid() && stream["codec_type"].toString() == "audio") audio=stream;
    }
    if (video.isVoid()) fail("The file has no playable video stream.");
    const auto rate=videoRational(video["avg_frame_rate"]), timeBase=videoRational(video["time_base"]);
    const double fps=static_cast<double>(rate["numerator"])/static_cast<double>(rate["denominator"]);
    const double start=video.hasProperty("start_time")?videoNumber(video["start_time"],"picture start"):0;
    double duration = 0;
    if (video.hasProperty("duration") && video["duration"].toString() != "N/A") duration = videoNumber(video["duration"],"picture duration");
    else {
        // Container length can include an audio tail or an absolute timestamp
        // offset. Determine the picture's end from its presentation packets.
        const auto packets = process({probe.getFullPathName(),"-v","quiet","-protocol_whitelist","file,pipe","-select_streams",video["index"].toString(),"-show_packets","-show_entries","packet=pts_time,duration_time","-of","csv=p=0",source.getFullPathName()},cancelled,16*1024*1024,120);
        if (packets.exit != 0) fail("Could not determine the picture interval.");
        double end = start; int count = 0;
        for (const auto& line : juce::StringArray::fromLines(packets.output.toString())) {
            if (line.trim().isEmpty()) continue;
            if (++count > 500000) fail("Too many video packets for linked import.");
            const auto fields = juce::StringArray::fromTokens(line,",","");
            if (fields.size() < 2) fail("The video lacks precise presentation timestamps.");
            const double pts = videoNumber(fields[0],"picture packet time"), length = videoNumber(fields[1],"picture packet length");
            if (length <= 0 || length > 60) fail("The video lacks precise presentation durations.");
            end = std::max(end, pts + length);
        }
        duration = end - start;
    }
    const int width=static_cast<int>(video["width"]),height=static_cast<int>(video["height"]);
    const auto geometry=linkedDisplayGeometry(source,static_cast<int>(video["index"]),cancelled,video);
    if (start < 0 || start + duration > 86400 || duration <= 0 || duration > 3600 || fps < 1 || fps > 240 || width < 1 || height < 1 || width > 8192 || height > 8192) fail(juce::String::fromUTF8("Linked import supports nonnegative picture timestamps ending within 24 hours, up to one hour, 8192 pixels and 1–240 fps."));
    const bool hasAudio=!audio.isVoid();
    const int channels=hasAudio?static_cast<int>(audio["channels"]):1;
    if (channels < 1 || channels > 2) fail("This first linked-import slice supports mono/stereo source audio. Choose a mono/stereo source copy.");
    const auto frames=static_cast<juce::int64>(std::llround(duration*48000.0));
    auto metadata=object(); put(metadata,"version",1);put(metadata,"filePath",source.getFullPathName());put(metadata,"sourceBytes",bytes);put(metadata,"sourceModified",modified);
    put(metadata,"sourceSha256",hash);put(metadata,"audioChannels",channels);
    put(metadata,"width",width);put(metadata,"height",height);put(metadata,"frameRate",rate);put(metadata,"timeBase",timeBase);
    put(metadata,"displayGeometry",geometry.metadata());
    put(metadata,"videoCodec",video["codec_name"]);
    put(metadata,"startTimestamp",start);put(metadata,"duration",static_cast<double>(frames)/48000.0);put(metadata,"videoStream",video["index"]);
    put(metadata,"audioStream",hasAudio?audio["index"]:juce::var(-1));put(metadata,"hasAudio",hasAudio);
    put(metadata,"audioStartTimestamp",hasAudio&&audio.hasProperty("start_time")?videoNumber(audio["start_time"],"audio start"):start);
    put(metadata,"audioRemoved",!hasAudio);put(metadata,"pictureEnabled",true);
    if (options["inspectOnly"].isBool() && static_cast<bool>(options["inspectOnly"])) {
        if (cancelled.load() || source.getSize()!=bytes || source.getLastModificationTime().toMilliseconds()!=modified)
            fail("The picture changed during inspection.");
        auto result=object();put(result,"success",true);put(result,"video",metadata);return result;
    }
    if (root == juce::File()) root=OpenStudioProductionData::directory("VideoImports");
    if (!root.createDirectory() || root.isSymbolicLink()) fail("Could not prepare video media storage.");
    if (root.getBytesFreeOnVolume() < frames*channels*4+64*1024*1024) fail("Not enough free space for the linked source audio.");
    const auto folder=root.getChildFile(juce::Uuid().toString());
    if (folder.exists() || !folder.createDirectory()) fail("Could not create a new linked media directory.");
    const auto wav=folder.getChildFile("source-audio.wav");
    try {
        juce::StringArray args{ffmpeg.getFullPathName(),"-hide_banner","-nostdin","-v","error","-n"};
        if (hasAudio) {
            args.addArray({"-copyts","-protocol_whitelist","file,pipe","-i",source.getFullPathName(),"-map","0:"+audio["index"].toString(),"-vn",
                "-af","asetpts=PTS-"+juce::String(start,12)+"/TB,aresample=48000:async=1:first_pts=0,apad,atrim=end_sample="+juce::String(frames)});
        } else args.addArray({"-f","lavfi","-i","anullsrc=r=48000:cl=mono","-af","atrim=end_sample="+juce::String(frames)});
        args.addArray({"-map_metadata","-1","-ar","48000","-ac",juce::String(channels),"-c:a","pcm_f32le",wav.getFullPathName()});
        const auto extracted=process(args,cancelled,1024*1024,300);
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(wav));
        if (extracted.exit != 0 || !reader || reader->lengthInSamples != frames || reader->sampleRate != 48000 || static_cast<int>(reader->numChannels) != channels) fail("Video source audio did not finish with the expected timeline length.");
        if (cancelled.load() || source.getSize()!=bytes || source.getLastModificationTime().toMilliseconds()!=modified) fail("The video changed or its import was cancelled.");
        put(metadata,"preparedAudioSha256",linkedMediaDigest(wav,cancelled));
        auto result=object();put(result,"success",true);put(result,"published",true);put(result,"video",metadata);put(result,"filePath",wav.getFullPathName());put(result,"sampleRate",48000);put(result,"channels",channels);put(result,"duration",metadata["duration"]);
        if(!ProjectFileStore::saveJsonDocument(folder.getChildFile("import.json"),juce::JSON::toString(result)))fail("The linked media record could not be saved.");
        return result;
    } catch (...) {
        // Only this newly created UUID child is owned by this operation.
        if (folder.isAChildOf(root) && !folder.isSymbolicLink()) folder.deleteRecursively();
        throw;
    }
}
