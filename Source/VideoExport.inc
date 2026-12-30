// Offline delivery only. All source intervals are relative to picture start PTS;
// the rendered DAW mix is the sole audio input to the delivered movie.
double exportNumber(const juce::var& v, double low, double high) {
    if (!(v.isInt() || v.isInt64() || v.isDouble())) fail("Invalid video export number.");
    const double n = static_cast<double>(v);
    if (!std::isfinite(n) || n < low || n > high) fail("Video export value exceeds the supported bounds.");
    return n;
}
bool publishDirectoryNoReplace(const juce::File& from, const juce::File& to) {
   #if JUCE_WINDOWS
    return MoveFileW(from.getFullPathName().toWideCharPointer(), to.getFullPathName().toWideCharPointer()) != 0;
   #elif JUCE_LINUX
    return syscall(SYS_renameat2, AT_FDCWD, from.getFullPathName().toRawUTF8(), AT_FDCWD, to.getFullPathName().toRawUTF8(), 1u) == 0;
   #elif JUCE_MAC
    return renamex_np(from.getFullPathName().toRawUTF8(), to.getFullPathName().toRawUTF8(), RENAME_EXCL) == 0;
   #else
    juce::ignoreUnused(from, to); return false;
   #endif
}
struct ExportPicture {
    juce::File file;
    VideoDisplayGeometry geometry;
    juce::int64 bytes = 0, modified = 0;
    int stream = 0, width = 0, height = 0;
    double start = 0, offset = 0, duration = 0, sourceStart = 0, sourceDuration = 0;
    double left = 0, top = 0, right = 1, bottom = 1;
    juce::Rectangle<int> hdrCrop;
};

constexpr const char* hdrMasteringFields[] {
    "red_x","red_y","green_x","green_y","blue_x","blue_y","white_point_x","white_point_y","min_luminance","max_luminance"
};
constexpr const char* hdrLightFields[] {"max_content","max_average"};

double hdr10MetadataRational(const juce::var& field) {
    const auto parts = juce::StringArray::fromTokens(field.toString(), "/", "");
    if (parts.size() != 2) fail("Invalid HDR10 mastering metadata.");
    const double numerator = videoNumber(parts[0], "mastering numerator");
    const double denominator = videoNumber(parts[1], "mastering denominator");
    if (numerator < 0 || denominator <= 0) fail("Invalid HDR10 mastering metadata.");
    return numerator / denominator;
}

bool sameHdr10Mastering(const juce::var& source, const juce::var& delivered) {
    for (const auto* k : hdrMasteringFields)
        if (std::abs(hdr10MetadataRational(source[k]) - hdr10MetadataRational(delivered[k])) > 1e-7)
            return false;
    return true;
}

bool sameHdr10ContentLight(const juce::var& source, const juce::var& delivered) {
    for (const auto* k : hdrLightFields)
        if (!source.hasProperty(k) || !delivered.hasProperty(k) || static_cast<int>(source[k]) != static_cast<int>(delivered[k]))
            return false;
    return true;
}

void addHdr10OutputColor(juce::StringArray& args) {
    args.addArray({"-color_range","tv","-colorspace","bt2020nc","-color_primaries","bt2020","-color_trc","smpte2084"});
}

void checkHdr10EditSpan(const juce::File& probe, const ExportPicture& picture, double start, double end,
                        const juce::var& reference, const std::atomic<bool>& cancelled) {
    // Inspect the decoded interval because dynamic side data may not appear in
    // stream information or the first group of a long source.
    const auto position = juce::String(std::max(0.0, start - .125), 12) + "%" + juce::String(end, 12);
    const auto result = process({probe.getFullPathName(),"-v","quiet","-protocol_whitelist","file,pipe",
        "-select_streams",juce::String(picture.stream),"-read_intervals",position,"-show_frames",
        "-show_entries","frame=pts_time:frame_side_data","-of","json",picture.file.getFullPathName()},
        cancelled,16*1024*1024,60);
    const auto metadata = juce::JSON::parse(result.output.toString());
    const auto* frames = metadata["frames"].getArray();
    if (result.exit != 0 || frames == nullptr || frames->isEmpty())
        fail("Could not verify HDR10 metadata throughout an edited source interval.");
    for (const auto& frame : *frames) if (const auto* sides = frame["side_data_list"].getArray())
        for (const auto& side : *sides) {
            const auto type = side["side_data_type"].toString();
            if (type.containsIgnoreCase("Dolby Vision") || type.containsIgnoreCase("DOVI")
                || type.containsIgnoreCase("2094") || type.containsIgnoreCase("HDR10+")
                || type.containsIgnoreCase("HDR Vivid"))
                fail("Dynamic HDR is unsupported for edited HDR10 delivery.");
            if ((type == "Mastering display metadata" && !sameHdr10Mastering(reference, side))
                || (type == "Content light level metadata" && !sameHdr10ContentLight(reference, side)))
                fail("The selected HDR10 interval changes its mastering or content light metadata.");
        }
}

// Query the actual runtime. A bundled minimal FFmpeg and a system build
// can expose different encoders on the same machine.
juce::String h264ExportEncoder(const juce::File& ffmpeg,const std::atomic<bool>& cancelled)
{
    if (!ffmpeg.existsAsFile()) return {};
    const auto response=process({ffmpeg.getFullPathName(),"-nostdin","-hide_banner","-encoders"},cancelled,512*1024,10);
    if (response.exit!=0) return {};
    juce::StringArray videoEncoders;
    for (const auto& row : juce::StringArray::fromLines(response.output.toString()))
    {
        auto fields = juce::StringArray::fromTokens(row.trim()," \t",{});
        fields.removeEmptyStrings();
        if (fields.size()>=2 && fields[0].startsWithChar('V')) videoEncoders.add(fields[1]);
    }
    for (const auto* name : {"libx264","libopenh264","h264_mf","h264_videotoolbox"})
        if (videoEncoders.contains(name)) return name;
    return {};
}
juce::var videoExportCapabilities() {
    auto result=object();put(result,"success",true);
    const auto ffmpeg=OpenStudioFFmpeg::findExecutable();put(result,"ffmpegPath",ffmpeg.getFullPathName());
    juce::File probe;try{probe=videoProbeExecutable(ffmpeg);}catch(const std::exception&){}
    put(result,"probeAvailable",probe.existsAsFile());put(result,"probePath",probe.getFullPathName());
    put(result,"bundledProbe",probe.existsAsFile()&&probe.getParentDirectory()==ffmpeg.getParentDirectory());
    const std::atomic<bool> cancelled{false};
    const auto encoder=h264ExportEncoder(ffmpeg,cancelled);
    put(result,"h264Available",encoder.isNotEmpty());put(result,"h264Encoder",encoder);return result;
}
juce::var exportLinkedVideo(const juce::var& options, const juce::File& workspace, const std::atomic<bool>& cancelled,
                           const ProductionTools::AudioRender& render, const ProductionTools::Progress& progress,
                           const std::function<juce::int64(const juce::File&)>& freeBytes = VideoDeliverySpace::availableBytes,
                           bool (*sameVolume)(const juce::File&, const juce::File&) = VideoDeliverySpace::sameVolume) {
    if (!render || cancelled.load()) fail("Video delivery needs an active audio renderer.");
    const auto ffmpeg = OpenStudioFFmpeg::findExecutable();
    if (!ffmpeg.existsAsFile()) fail("FFmpeg is unavailable.");
    const auto probe = videoProbeExecutable(ffmpeg);
    const auto parentPath = options["parent"].toString(), name = options["name"].toString();
    if (!juce::File::isAbsolutePath(parentPath) || name.isEmpty() || name.length() > 80
        || !name.containsOnly("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_ ") || name.endsWithChar(' ')) fail("Choose an existing folder and a simple new delivery name.");
    const juce::File parent(parentPath), target = parent.getChildFile(name);
    if (!parent.isDirectory() || parent.isSymbolicLink() || target.exists()) fail("Delivery destination is unavailable or already exists. Nothing was overwritten.");
    const double start = exportNumber(options["start"], 0, 86400), end = exportNumber(options["end"], 0, 86400);
    const int numerator = static_cast<int>(exportNumber(options["fpsNumerator"], 1, 60000));
    const int denominator = static_cast<int>(exportNumber(options["fpsDenominator"], 1, 1001));
    const double fps = double(numerator) / denominator;
    const auto rate = juce::String(numerator) + "/" + juce::String(denominator);
    const bool copy = options["pictureMode"].toString() == "copy";
    const int width = static_cast<int>(exportNumber(options["width"], copy?1:16, copy?8192:3840)), height = static_cast<int>(exportNumber(options["height"], copy?1:16, copy?8192:3840));
    if (fps < 1 || fps > 60 || (!copy && (width % 2 || height % 2 || std::min(width,height)>2160)) || end <= start || end - start > (copy ? 3600 : 1800))
        fail(juce::String::fromUTF8("Delivery supports even canvases up to 3840×2160 in either orientation, 1–60 fps and up to 30 minutes."));
    const bool largeCanvas = !copy && (std::max(width,height)>1920 || std::min(width,height)>1080);
    if (largeCanvas && (fps > 30 || end-start > 60)) fail("Encoded canvases above Full HD support up to 60 seconds at 30 fps.");
    const int frames = static_cast<int>(std::ceil((end - start) * fps - 1e-7));
    const double duration = frames / fps, renderEnd = start + duration;
    const auto format = options["format"].toString();
    const auto colorMode = options["colorMode"].toString();
    const bool editedHdr10 = colorMode == "hdr10";
    if (options.hasProperty("colorMode") && colorMode != "sdr" && !editedHdr10)
        fail("Unsupported video delivery color mode.");
    if (editedHdr10 && (copy || format != "mkv" || largeCanvas || fps > 30 || end - start > 60))
        fail("Edited HDR10 needs lossless Matroska at up to Full HD, 30 fps and 60 seconds.");
    const auto codec=options.hasProperty("videoCodec")?options["videoCodec"].toString():juce::String("mpeg4");
    if(codec!="mpeg4"&&codec!="h264")fail("Unsupported requested video codec.");
    if(format=="mkv"&&options.hasProperty("videoCodec"))fail("Matroska uses FFV1; MP4 codec controls do not apply.");
    if ((format != "mp4" && format != "mkv") || (!copy && options["pictureMode"].toString() != "encode")) fail("Unsupported video delivery format/mode.");
    const bool encodeH264 = !copy && format=="mp4" && codec=="h264";
    const auto encoder = encodeH264 ? h264ExportEncoder(ffmpeg,cancelled) : juce::String();
    if (encodeH264 && encoder.isEmpty())
        fail("The selected FFmpeg runtime has no supported H.264 encoder. Choose MPEG-4 Part 2 or Matroska.");
    const auto* rawPictures = options["pictures"].getArray();
    if (!rawPictures || rawPictures->isEmpty() || rawPictures->size() > 256) fail(juce::String::fromUTF8("Choose 1–256 enabled linked picture segments."));
    std::vector<ExportPicture> pictures;
    std::map<std::string, juce::var> inspectedSources;
    std::vector<int> boundaries { 0, frames };
    const auto boundary = [&](double t) { return juce::jlimit(0, frames, static_cast<int>(std::ceil((t - start) * fps - 1e-7))); };
    for (const auto& v : *rawPictures) {
        ExportPicture p;
        p.file = media(v); p.bytes = static_cast<juce::int64>(exportNumber(v["sourceBytes"], 1, 8.0 * 1024 * 1024 * 1024));
        p.modified = static_cast<juce::int64>(exportNumber(v["sourceModified"], 0, 1e15));
        p.stream = static_cast<int>(exportNumber(v["videoStream"], 0, 1024));
        p.width = static_cast<int>(exportNumber(v["width"], 1, 8192)); p.height = static_cast<int>(exportNumber(v["height"], 1, 8192));
        p.start = exportNumber(v["start"], 0, 86400); p.offset = exportNumber(v["offset"], 0, 3600);
        p.duration = exportNumber(v["duration"], .000001, 3600); p.sourceStart = exportNumber(v["startTimestamp"], 0, 86400);
        p.sourceDuration = exportNumber(v["sourceDuration"], .000001, 3600);
        if (p.offset + p.duration > p.sourceDuration + 1.0 / 48000 || p.sourceStart + p.sourceDuration > 86400) fail("Picture edit exceeds its source interval.");
        if (v["crop"].isObject()) {
            p.left = exportNumber(v["crop"]["left"], 0, 1); p.top = exportNumber(v["crop"]["top"], 0, 1);
            p.right = exportNumber(v["crop"]["right"], 0, 1); p.bottom = exportNumber(v["crop"]["bottom"], 0, 1);
            if (p.right - p.left < .01 - 1e-9 || p.bottom - p.top < .01 - 1e-9) fail("Invalid picture crop.");
        }
        if (p.file.isSymbolicLink() || p.file.getSize() != p.bytes || p.file.getLastModificationTime().toMilliseconds() != p.modified) fail("A video source changed. Relink/reimport it before export.");
        const auto key = (p.file.getFullPathName()+":"+juce::String(p.stream)).toStdString();
        if (inspectedSources.find(key) == inspectedSources.end()) {
            const auto inspected = process({probe.getFullPathName(),"-v","quiet","-protocol_whitelist","file,pipe","-select_streams",juce::String(p.stream),"-show_streams","-of","json",p.file.getFullPathName()},cancelled,1024*1024,30);
            const auto info = juce::JSON::parse(inspected.output.toString())["streams"][0];
            if (inspected.exit != 0 || info["codec_type"].toString() != "video" || static_cast<int>(info["width"]) != p.width || static_cast<int>(info["height"]) != p.height) fail("Picture stream metadata no longer matches the linked source.");
            inspectedSources.emplace(key,info);
        }
        const auto& info = inspectedSources.at(key);
        if (static_cast<int>(info["width"]) != p.width || static_cast<int>(info["height"]) != p.height)
            fail("A picture edit's coded dimensions differ from its original stream.");
        p.geometry = VideoDisplayGeometry::inspect(info);
        if (editedHdr10) {
            const auto& g = p.geometry;
            if (!g.hdr10 || g.fieldOrder != "progressive" || g.sarNumerator != g.sarDenominator || g.rotation != 0
                || (!pictures.empty() && (pictures.front().file != p.file || pictures.front().stream != p.stream)))
                fail("Edited HDR10 needs one progressive HDR10 source with square pixels and no rotation.");
            const int x = static_cast<int>(std::round(g.width * p.left)), y = static_cast<int>(std::round(g.height * p.top));
            const int right = static_cast<int>(std::round(g.width * p.right)), bottom = static_cast<int>(std::round(g.height * p.bottom));
            if (((x | y | right | bottom) & 1) != 0 || right <= x || bottom <= y)
                fail("HDR10 crops need even pixel edges for the 4:2:0 chroma samples.");
            p.hdrCrop = {x,y,right-x,bottom-y};
        } else if (p.geometry.hdr10 && !copy) {
            fail("Choose edited HDR10 Matroska or original-picture MP4 copy for an HDR10 source.");
        }
        pictures.push_back(p); boundaries.push_back(boundary(p.start)); boundaries.push_back(boundary(p.start + p.duration));
    }
    juce::var hdrReference;
    if (editedHdr10) {
        std::vector<std::pair<double,double>> coverage;
        for (const auto& p : pictures)
            coverage.emplace_back(std::max(start, p.start), std::min(end, p.start + p.duration));
        std::sort(coverage.begin(), coverage.end());
        double covered = start;
        for (const auto& span : coverage) {
            if (span.second <= span.first) continue;
            if (span.first > covered + 1e-8) fail("Edited HDR10 delivery does not support picture gaps or tails.");
            covered = std::max(covered, span.second);
        }
        if (covered < end - 1e-8) fail("Edited HDR10 delivery does not support picture gaps or tails.");
        const auto& original = pictures.front();
        const auto info = inspectedSources.at((original.file.getFullPathName()+":"+juce::String(original.stream)).toStdString());
        if (!Hdr10Container::hasLimitedBt2020Pq(original.file,info["id"].toString().getHexValue32()))
            fail("HDR10 editing requires explicit BT.2020/PQ color tags in the original MP4 track.");
        hdrReference = juce::JSON::parse(hdr10StaticMetadata(original.file,original.stream,cancelled));
    }
    const auto* stems = options["stems"].getArray();
    if (!stems || stems->size() > 16) fail("At most 16 optional audio stems are supported.");
    juce::StringArray stemIds;
    for (const auto& s : *stems) { const auto id = s["id"].toString(); if (id.isEmpty() || id.length() > 128 || stemIds.contains(id)) fail("Invalid/duplicate stem selection."); stemIds.add(id); }
    const auto deliveryItems = options["deliveryItems"];
    if (options.hasProperty("deliveryItems")) {
        const auto* items = deliveryItems.getArray();
        if (!items || items->isEmpty() || items->size()>4096 || !stems->isEmpty()) fail("Choose placed dialogue and audio beds for scoped delivery.");
        juce::StringArray ids;
        for (const auto& item : *items) {
            const auto id=item["clipId"].toString();
            if (id.isEmpty() || ids.contains(id) || item["filePath"].toString().isEmpty() || item["trackId"].toString().isEmpty()
                || !(static_cast<double>(item["duration"])>0)) fail("Invalid scoped audio placement.");
            ids.add(id);
        }
    }
    const auto subtitles = options["subtitles"].toString();
    if (subtitles.getNumBytesAsUTF8() > 1024 * 1024) fail("Subtitles exceed 1 MiB.");
    if (copy) {
        const auto& p = pictures.front();
        if (pictures.size() != 1 || format != "mp4" || p.sourceStart != 0 || p.offset != 0 || std::abs(p.start - start) > 1e-7
            || std::abs(p.duration - p.sourceDuration) > 1.0 / 48000 || std::abs(end - start - p.duration) > 1.0 / 48000
            || p.left != 0 || p.top != 0 || p.right != 1 || p.bottom != 1) fail("Stream copy requires one complete, uncropped picture with zero source PTS and no gaps, trims or tail. Use edited-picture encoding.");
        const auto info = inspectedSources.at((p.file.getFullPathName()+":"+juce::String(p.stream)).toStdString());
        const auto r = videoRational(info["avg_frame_rate"]);
        if (!juce::StringArray{"h264","hevc","mpeg4"}.contains(info["codec_name"].toString())
            || std::abs(videoNumber(info["start_time"],"copy start")) > 1e-7
            || std::abs(static_cast<double>(r["numerator"])/static_cast<double>(r["denominator"])-fps) > 1e-7) fail("Source codec/timing is not compatible with unchanged-picture MP4 copy. Use encoding.");
    }
    const auto space = VideoDeliverySpace::estimate(width,height,frames,fps,stemIds.size(),copy,pictures.front().bytes,
                                                   largeCanvas || editedHdr10,format=="mkv",format=="mp4"&&codec=="h264");
    const bool needsWorkspace = space.workspace > 0;
    const auto staging = space.selectStaging(freeBytes(parent), needsWorkspace ? freeBytes(workspace) : 0,
                                             needsWorkspace && sameVolume(parent, workspace));
    if (staging == VideoDeliverySpace::PictureStaging::insufficientSpace) {
        const auto required = VideoDeliverySpace::add(VideoDeliverySpace::add(space.destination, space.workspace),
                                                      VideoDeliverySpace::admissionMargin);
        fail("Insufficient free space for the delivery WAVs, picture and staging. Shorten the range, remove stems or choose a drive with "
             + juce::File::descriptionOfSizeInBytes(required) + " free for the complete export.");
    }
    const bool stagePicturesAtDestination = staging == VideoDeliverySpace::PictureStaging::destination;
    VideoDeliverySpace::Monitor storage(cancelled,[&] {
        return freeBytes(parent) >= VideoDeliverySpace::minimumFree &&
               (!needsWorkspace || stagePicturesAtDestination || freeBytes(workspace) >= VideoDeliverySpace::minimumFree);
    });
    // Stage next to the destination, then publish the whole package without replacement.
    const auto stage = parent.getChildFile(".openstudio-video-" + juce::Uuid().toString());
    std::error_code ec;
   #if JUCE_WINDOWS
    const std::filesystem::path stagePath(stage.getFullPathName().toWideCharPointer());
   #else
    const std::filesystem::path stagePath(stage.getFullPathName().toStdString());
   #endif
    if (!std::filesystem::create_directory(stagePath, ec) || ec) fail("Cannot create video delivery staging folder.");
    try {
        const auto pictureWorkspace = stagePicturesAtDestination ? stage.getChildFile("picture-staging") : workspace;
        if (stagePicturesAtDestination && pictureWorkspace.createDirectory().failed())
            fail("Cannot create the temporary picture folder on the export drive.");
        const auto check = [&] {
            storage.check();
            for (const auto& p : pictures) if (p.file.getSize() != p.bytes || p.file.getLastModificationTime().toMilliseconds() != p.modified) fail("Picture source changed during export.");
        };
        // Ordinary audio renders also write diagnostics with private paths.
        // Promote only validated WAVs from a separate directory on this volume.
        const auto audioWorkspace = stage.getChildFile("audio-staging");
        if (audioWorkspace.createDirectory().failed() || audioWorkspace.isSymbolicLink())
            fail("Cannot create the temporary audio folder on the export drive.");
        const auto audio = stage.getChildFile("mix.wav");
        const auto stagedMix = audioWorkspace.getChildFile(audio.getFileName());
        check(); if (progress) progress("Rendering DAW master mix", .05);
        if (!render(deliveryItems.isArray()?"selected_items_master":"master",start,renderEnd,stagedMix,storage.cancellation(),deliveryItems))
            fail(deliveryItems.isArray() ? "Dub render failed. Check the approved audio files and track routing, or retry if cancelled."
                                         : "DAW master render failed or was cancelled.");
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        const auto validateAudio = [&](const juce::File& file) {
            std::unique_ptr<juce::AudioFormatReader> r(formats.createReaderFor(file));
            if (!r || r->sampleRate != 48000 || r->numChannels != 2 || std::abs(r->lengthInSamples - std::llround(duration*48000)) > 1) fail("Rendered audio does not match the delivery interval.");
        };
        const auto promoteAudio = [&](const juce::File& file) {
            validateAudio(file);
            if (file.isSymbolicLink() || !file.moveFileTo(stage.getChildFile(file.getFileName())))
                fail("Could not prepare the rendered WAV for delivery.");
        };
        promoteAudio(stagedMix);
        for (int i = 0; i < stems->size(); ++i) {
            check(); if (progress) progress("Rendering stem " + juce::String(i+1), .15);
            const auto file = audioWorkspace.getChildFile("stem-" + juce::String(i+1).paddedLeft('0',2) + ".wav");
            if (!render("stem:"+stemIds[i],start,renderEnd,file,storage.cancellation(),{})) fail("Stem render failed or was cancelled.");
            promoteAudio(file);
        }
        if (audioWorkspace.isSymbolicLink() || !audioWorkspace.deleteRecursively())
            fail("Could not remove private audio diagnostics before publishing the delivery.");
        const auto run = [&](juce::StringArray args) {
            check(); const auto r = process(args,storage.cancellation(),1024*1024,1800);
            if(r.exit!=0&&encodeH264&&args.contains(encoder))fail("H.264 encoding failed with "+encoder+". Check FFmpeg or choose MPEG-4 Part 2 or Matroska. "+r.output.toString().substring(0,1200));
            if (r.exit != 0) fail("Video encoding/mux failed: " + r.output.toString().substring(0,1500));
        };
        const auto movie = stage.getChildFile("video." + format);
        juce::StringArray args {ffmpeg.getFullPathName(),"-hide_banner","-nostdin","-v","error","-n","-threads","2","-filter_threads","1"};
        juce::int64 intermediateBytes = 0;
        if (copy) {
            args.addArray({"-protocol_whitelist","file,pipe","-i",pictures.front().file.getFullPathName(),"-i",audio.getFullPathName(),"-map","0:"+juce::String(pictures.front().stream),"-map","1:a:0","-c:v","copy"});
        } else {
            std::sort(boundaries.begin(),boundaries.end()); boundaries.erase(std::unique(boundaries.begin(),boundaries.end()),boundaries.end());
            juce::String concat = "ffconcat version 1.0\n";
            for (size_t b = 0; b+1 < boundaries.size(); ++b) {
                const int first = boundaries[b], count = boundaries[b+1]-first;
                if (count <= 0) continue;
                const double timeline = start + first/fps;
                const ExportPicture* chosen = nullptr;
                // Frontend supplies upper tracks first, with later clips first within each track.
                for (const auto& p : pictures) if (timeline+1e-8 >= p.start && timeline < p.start+p.duration-1e-8) { chosen=&p; break; }
                if (progress) progress("Encoding picture segment " + juce::String(static_cast<int>(b+1)), .2 + .55*first/frames);
                const auto part = pictureWorkspace.getChildFile("picture-"+juce::String(static_cast<int>(b))+(editedHdr10?".mkv":".nut"));
                juce::StringArray a {ffmpeg.getFullPathName(),"-hide_banner","-nostdin","-v","error","-n","-threads","2","-filter_threads","1"};
                juce::String filter;
                if (chosen) {
                    const auto& p = *chosen;
                    const double sourceTime = p.sourceStart+p.offset+timeline-p.start;
                    addSampledVideoInput(a,p.file,p.stream,sourceTime);
                    const auto& g = p.geometry;
                    if (editedHdr10) {
                        checkHdr10EditSpan(probe,p,sourceTime,sourceTime+count/fps,hdrReference,storage.cancellation());
                        const auto crop = p.hdrCrop;
                        // The pinned pad filter's limited-range black has U/V=514.
                        // Its full-range gray 16 draws exact Y/U/V=64/512/512.
                        // The tag-only filters leave the active picture samples intact.
                        filter = g.cadenceFilter + videoSamplingFilter(sourceTime,rate) + ",crop="
                            + juce::String(crop.getWidth()) + ":" + juce::String(crop.getHeight()) + ":"
                            + juce::String(crop.getX()) + ":" + juce::String(crop.getY()) + ":exact=1,scale="
                            + juce::String(width) + ":" + juce::String(height)
                            + ":force_original_aspect_ratio=decrease:force_divisible_by=2:in_range=tv:out_range=tv,setparams=range=full,"
                              "pad=" + juce::String(width) + ":" + juce::String(height)
                            + ":trunc((ow-iw)/4)*2:trunc((oh-ih)/4)*2:0x101010,setparams=range=limited,setsar=1,tpad=stop_mode=clone:stop_duration=1";
                    } else {
                        filter=g.filters()+videoSamplingFilter(sourceTime,rate)+",crop="
                            +juce::String(std::max(1,static_cast<int>(std::round(g.width*(p.right-p.left)))))+":"+juce::String(std::max(1,static_cast<int>(std::round(g.height*(p.bottom-p.top)))))+":"
                            +juce::String(static_cast<int>(std::floor(g.width*p.left)))+":"+juce::String(static_cast<int>(std::floor(g.height*p.top)))+":exact=1,scale="+juce::String(width)+":"+juce::String(height)+":force_original_aspect_ratio=decrease,pad="+juce::String(width)+":"+juce::String(height)+":(ow-iw)/2:(oh-ih)/2:black,setsar=1,tpad=stop_mode=clone:stop_duration=1";
                    }
                } else {
                    if (editedHdr10) fail("Edited HDR10 delivery does not support picture gaps or tails.");
                    a.addArray({"-f","lavfi","-i","color=c=black:s="+juce::String(width)+"x"+juce::String(height)+":r="+rate});
                    filter="setsar=1";
                }
                a.addArray({"-vf",filter,"-frames:v",juce::String(count),"-an","-sn","-dn","-map_metadata","-1","-c:v","ffv1","-pix_fmt",editedHdr10?"yuv420p10le":"yuv420p","-threads","2"});
                if (editedHdr10) addHdr10OutputColor(a);
                a.add(part.getFullPathName());
                run(a);
                const auto partBytes = part.getSize();
                if (partBytes < 256) fail("A picture segment produced no frames.");
                intermediateBytes = VideoDeliverySpace::add(intermediateBytes,partBytes);
                // Paths are generated numeric names in the owned workspace, not user text.
                concat += "file '"+part.getFileName()+"'\nduration "+juce::String(count/fps,12)+"\n";
            }
            const auto list = pictureWorkspace.getChildFile("pictures.ffconcat");
            if (!list.replaceWithText(concat)) fail("Cannot write picture assembly list.");
            // HDR parts need Matroska to carry static metadata. Rebuild timing
            // from their ordered frames instead of resampling 1 ms container PTS.
            const auto pictureTiming = editedHdr10
                ? "settb=expr="+juce::String(denominator)+"/"+juce::String(numerator)+",setpts=N"
                : "fps="+rate+",tpad=stop_mode=clone:stop_duration=1,trim=end_frame="+juce::String(frames);
            args.addArray({"-f","concat","-safe","1","-i",list.getFullPathName(),"-i",audio.getFullPathName(),"-map","0:v:0","-map","1:a:0","-vf",pictureTiming,"-c:v",format=="mp4"?(codec=="h264"?encoder:juce::String("mpeg4")):"ffv1"});
            if (editedHdr10) {
                args.addArray({"-pix_fmt","yuv420p10le","-r:v",rate,"-fps_mode:v","cfr"});
                addHdr10OutputColor(args);
            }
            if (encodeH264) {
                args.addArray({"-b:v",juce::String(VideoDeliverySpace::h264Bitrate(width,height,fps)),"-bf","0"});
                if (encoder=="h264_mf") args.addArray({"-hw_encoding","0","-profile:v","100","-pix_fmt","nv12"});
                else
                {
                    args.addArray({"-pix_fmt","yuv420p"});
                    if (encoder=="libx264") args.addArray({"-preset","fast","-threads:v","2"});
                    if (encoder=="h264_videotoolbox") args.addArray({"-allow_sw","1"});
                }
            } else if(format=="mp4") args.addArray({"-q:v","2","-bf","0"});
        }
        if (format == "mkv" && !copy)
        {
            // FFV1 inputs now exist. Reforecast the mux using measured picture
            // bytes plus a margin for re-encoding and its second PCM audio copy.
            const auto forecast = VideoDeliverySpace::add(VideoDeliverySpace::add(intermediateBytes, intermediateBytes / 8), audio.getSize());
            if (freeBytes(parent) < VideoDeliverySpace::add(forecast, VideoDeliverySpace::minimumFree))
                fail("Insufficient destination space to assemble the lossless movie from the rendered picture and audio.");
        }
        args.addArray({"-map_metadata","-1","-map_chapters","-1","-sn","-dn","-c:a",format=="mp4"?"aac":"pcm_f32le","-ar","48000","-ac","2","-t",juce::String(duration,12),"-threads","2"});
        if(format=="mp4")args.addArray({"-b:a","192k","-movflags","+faststart"});
        args.add(movie.getFullPathName()); if(progress)progress("Muxing picture with DAW audio",.8); run(args);
        check();
        const auto inspected = process({probe.getFullPathName(),"-v","quiet","-count_frames","-show_streams","-show_format","-of","json",movie.getFullPathName()},storage.cancellation(),1024*1024,1800);
        const auto output = juce::JSON::parse(inspected.output.toString());
        if(inspected.exit!=0 || !output["streams"].isArray() || output["streams"].size()!=2
            || output["streams"][0]["codec_type"].toString()!="video" || output["streams"][1]["codec_type"].toString()!="audio"
            || (!copy && output["streams"][0]["codec_name"].toString()!=(format=="mkv"?"ffv1":codec=="h264"?"h264":"mpeg4"))
            || (!copy && output["streams"][0]["nb_read_frames"].toString().getIntValue()!=frames)
            || output["streams"][1]["sample_rate"].toString().getIntValue()!=48000 || static_cast<int>(output["streams"][1]["channels"])!=2
            || std::abs(videoNumber(output["format"]["duration"],"delivery duration")-duration)>std::max(1/fps,.05)) fail("Muxed video failed its stream/duration check.");
        const auto delivered = VideoDisplayGeometry::inspect(output["streams"][0], editedHdr10);
        const auto& sourceGeometry = pictures.front().geometry;
        bool verifiedHdr10=false;
        if (editedHdr10) {
            if (!delivered.hdr10) fail("The edited movie lost its verified limited-range 10-bit BT.2020/PQ format.");
            const auto actual = juce::JSON::parse(hdr10StaticMetadata(movie,0,storage.cancellation()));
            if (!sameHdr10Mastering(hdrReference,actual) || !sameHdr10ContentLight(hdrReference,actual))
                fail("The edited movie did not retain the source HDR10 mastering and light-level declarations.");
        } else if (sourceGeometry.hdr10) {
            const auto& original=pictures.front();
            const auto originalInfo=inspectedSources.at((original.file.getFullPathName()+":"+juce::String(original.stream)).toStdString());
            if (!copy || !delivered.hdr10 || !Hdr10Container::hasLimitedBt2020Pq(original.file,originalInfo["id"].toString().getHexValue32())
                || !Hdr10Container::hasLimitedBt2020Pq(movie,output["streams"][0]["id"].toString().getHexValue32())
                || hdr10StaticMetadata(original.file,original.stream,storage.cancellation())!=hdr10StaticMetadata(movie,0,storage.cancellation()))
                fail("The delivered HDR10 color or static mastering metadata changed.");
            if (progress) progress("Verifying original HDR10 picture",.94);
            const auto digest=[&](const juce::File& file,int stream) {
                const auto hash=process({ffmpeg.getFullPathName(),"-nostdin","-v","error","-protocol_whitelist","file,pipe","-i",file.getFullPathName(),
                    "-map","0:"+juce::String(stream),"-c:v","copy","-hash","sha256","-f","hash","pipe:1"},storage.cancellation(),1024,1800);
                const auto line=hash.output.toString().trim();
                if (hash.exit!=0 || !line.startsWith("SHA256=") || line.length()!=71 || !line.substring(7).containsOnly("0123456789abcdef"))
                    fail("Could not verify the HDR10 packet digest.");
                return line;
            };
            if (digest(original.file,original.stream)!=digest(movie,0)) fail("The original HDR10 picture packets changed during muxing.");
            verifiedHdr10=true;
        }
        if (copy ? (delivered.rotation != sourceGeometry.rotation || delivered.width != sourceGeometry.width || delivered.height != sourceGeometry.height
                    || delivered.sarNumerator*double(sourceGeometry.sarDenominator) != sourceGeometry.sarNumerator*double(delivered.sarDenominator)
                    || (sourceGeometry.fieldOrder != "unknown" && sourceGeometry.fieldOrder != "progressive" && delivered.fieldOrder != sourceGeometry.fieldOrder))
                 : (delivered.rotation != 0 || delivered.sarNumerator != delivered.sarDenominator || delivered.width != width || delivered.height != height
                    || (delivered.fieldOrder != "unknown" && delivered.fieldOrder != "progressive")))
            fail("Muxed picture orientation, pixel aspect or field order differs from the delivery settings.");
        // Decode the actual muxed streams before publication; never trust only separate inputs.
        run({ffmpeg.getFullPathName(),"-hide_banner","-nostdin","-v","error","-xerror","-threads","2","-i",movie.getFullPathName(),"-map","0:v:0","-map","0:a:0","-f","null","-"});
        if(subtitles.isNotEmpty()&&!stage.getChildFile("subtitles.srt").replaceWithText(subtitles))fail("Cannot save delivery subtitles.");
        // This file travels with a delivery. Only include public package fields.
        juce::Array<juce::var> subtitleFiles;
        if(subtitles.isNotEmpty())subtitleFiles.add("subtitles.srt");
        if(const auto* extra=options["sidecars"].getArray()){
            if(extra->size()>128)fail("Too many subtitle languages.");
            for(const auto& sidecar:*extra){
                const auto scope=sidecar["scope"].toString(), body=sidecar["text"].toString();
                if(scope.isEmpty()||scope.length()>40||!(scope=="@lyrics"||scope.containsOnly("abcdefghijklmnopqrstuvwxyz0123456789-"))||body.getNumBytesAsUTF8()>1024*1024)fail("Invalid subtitle sidecar.");
                const auto sidecarName="subtitles-"+(scope=="@lyrics"?juce::String("lyrics"):scope)+".srt";
                if(subtitleFiles.contains(juce::var(sidecarName))||!stage.getChildFile(sidecarName).replaceWithText(body))fail("Cannot write subtitle sidecar.");
                subtitleFiles.add(sidecarName);
            }
        }
        auto report=object();
        put(report,"subtitleFiles",subtitleFiles);
        if (const auto* items = deliveryItems.getArray()) {
            // The render plan also contains absolute paths, private identifiers
            // and fingerprints. Never serialize it into a shareable package.
            juce::Array<juce::var> included;
            for (const auto& source : *items) {
                auto item = object();
                put(item,"role",source["role"].toString() == "bed" ? "bed" : "dialogue");
                for (const auto* key : {"start", "offset", "duration"})
                    put(item,key,static_cast<double>(source[key]));
                included.add(item);
            }
            put(report,"includedItems",included);
            put(report,"audioLanguage",options["audioLanguage"].toString());
            put(report,"partialPreview",static_cast<bool>(options["partialPreview"]));
            put(report,"missingLineCount",options["missingLines"].isArray()
                ? options["missingLines"].size() : static_cast<int>(options["missingLineCount"]));
        }
        if (verifiedHdr10) put(report,"verifiedHdr10OriginalPicture",true);
        if (editedHdr10) {
            put(report,"verifiedHdr10EditedPicture",true);
            put(report,"colorMode","hdr10");
            put(report,"staticMetadataPolicy","source-declarations");
        }
        if (subtitles.isNotEmpty() && options.hasProperty("captionScope")) put(report,"captionScope",options["captionScope"]);
        put(report,"formatVersion",2);put(report,"format",format);put(report,"pictureMode",copy?"copy":"encode");
        put(report,"start",start);put(report,"end",end);put(report,"actualDuration",duration);
        put(report,"frameCount",output["streams"][0]["nb_read_frames"].toString().getIntValue());put(report,"sampleRate",48000);
        put(report,"videoFile",movie.getFileName());put(report,"mixFile",audio.getFileName());
        if(subtitles.isNotEmpty())put(report,"subtitlesFile","subtitles.srt");
        juce::Array<juce::var> streams, edits, stemFiles;
        for(const auto& stream:*output["streams"].getArray()){
            auto item=object();
            for(const auto* field:{"codec_type","codec_name","profile","width","height","pix_fmt","color_range","color_space","color_transfer","color_primaries","avg_frame_rate","channels","sample_rate"})
                if(stream.hasProperty(field))put(item,field,stream[field]);
            streams.add(item);
        }
        for(const auto& p:pictures){
            auto item=object(), crop=object();
            put(item,"start",p.start);put(item,"duration",p.duration);put(item,"sourceOffset",p.offset);
            put(crop,"left",p.left);put(crop,"top",p.top);put(crop,"right",p.right);put(crop,"bottom",p.bottom);
            put(item,"crop",crop);edits.add(item);
        }
        for(int i=0;i<stems->size();++i)stemFiles.add("stem-"+juce::String(i+1).paddedLeft('0',2)+".wav");
        put(report,"outputStreams",streams);put(report,"edits",edits);put(report,"stemFiles",stemFiles);
        put(report,"videoEncoder",copy?"copy":format=="mkv"?"ffv1":codec=="h264"?encoder:juce::String("mpeg4"));
        put(report,"tailPolicy",editedHdr10?"Continuous HDR10 picture only. Audio ends at the rounded-up output frame boundary. No implicit effect tail."
                                                       :"Black picture in gaps and after picture end; audio ends at the rounded-up output frame boundary. No implicit effect tail.");
        put(report,"audioQuality","not_asserted");put(report,"physicalSync","not_asserted");
        if(!ProjectFileStore::saveJsonDocument(stage.getChildFile("delivery.json"),juce::JSON::toString(report)))fail("Cannot save video delivery report.");
        if (stagePicturesAtDestination && (pictureWorkspace.isSymbolicLink() || !pictureWorkspace.deleteRecursively()))
            fail("Could not remove the temporary picture files before publishing the delivery.");
        check(); if(!publishDirectoryNoReplace(stage,target))fail("Delivery destination appeared or publication failed. Nothing was overwritten.");
        auto result=object();put(result,"success",true);put(result,"published",true);put(result,"directory",target.getFullPathName());put(result,"videoPath",target.getChildFile(movie.getFileName()).getFullPathName());put(result,"duration",duration);put(result,"frames",frames);return result;
    } catch (...) {
        if(stage.isAChildOf(parent)&&stage.getFileName().startsWith(".openstudio-video-")&&!stage.isSymbolicLink())stage.deleteRecursively();
        storage.check();
        throw;
    }
}
