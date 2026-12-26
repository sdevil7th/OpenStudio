#include "Hdr10Container.h"
#include "VideoHdr10Preview.inc"

// Millisecond containers round a regular 30 fps clock to 0, 33, 67, 100, ...
// Recover the nominal instant only for timestamps that round-trip to the stored
// tick. Off-grid timestamps retain their actual presentation time, including gaps.
juce::String millisecondCadenceFilter(const juce::var& stream) {
    const auto rateText = stream["avg_frame_rate"].toString();
    const auto start = stream["start_pts"];
    if (stream["time_base"].toString() != "1/1000" || rateText != stream["r_frame_rate"].toString()
        || rateText.isEmpty() || rateText == "0/0" || !(start.isInt() || start.isInt64()))
        return {};
    const auto rate = videoRational(rateText);
    const auto numerator = static_cast<juce::int64>(rate["numerator"]);
    const auto denominator = static_cast<juce::int64>(rate["denominator"]);
    const auto startMs = static_cast<juce::int64>(start);
    if (startMs < 0 || startMs > 86400000 || numerator < denominator || numerator > 240 * denominator
        || (1000 * denominator) % numerator == 0)
        return {};
    const auto origin = juce::String(startMs * 1000000);
    const auto period = juce::String(1000000000 * denominator);
    const auto frequency = juce::String(numerator);
    const auto grid = "round((PTS-" + origin + ")*" + frequency + "/" + period + ")*" + period + "/" + frequency + "+" + origin;
    return "settb=1/1000000000,setpts='st(0," + grid
        + ");if(eq(round(ld(0)/1000000)*1000000,PTS),round(ld(0)),PTS)',";
}

// The coded raster identifies a stream. Edits address its upright, square-pixel picture.
struct VideoDisplayGeometry {
    int width = 0, height = 0, squareWidth = 0, codedHeight = 0, rotation = 0;
    int sarNumerator = 1, sarDenominator = 1;
    bool hdr10 = false;
    juce::String fieldOrder;
    juce::String cadenceFilter;

    static VideoDisplayGeometry inspect(const juce::var& stream, bool allowEditedHdr10 = false) {
        VideoDisplayGeometry g;
        g.cadenceFilter = millisecondCadenceFilter(stream);
        const int codedWidth = static_cast<int>(stream["width"]);
        g.codedHeight = static_cast<int>(stream["height"]);
        if (codedWidth < 1 || codedWidth > 8192 || g.codedHeight < 1 || g.codedHeight > 8192)
            fail("Unsupported picture dimensions.");
        const auto transfer = stream["color_transfer"].toString();
        if (transfer == "smpte2084" || transfer == "arib-std-b67") {
            const auto codec = stream["codec_name"].toString();
            const bool supportedCodec = (codec == "hevc" && stream["profile"].toString() == "Main 10")
                || (allowEditedHdr10 && codec == "ffv1");
            g.hdr10 = transfer=="smpte2084" && supportedCodec
                && stream["pix_fmt"].toString()=="yuv420p10le" && stream["color_primaries"].toString()=="bt2020"
                && stream["color_space"].toString()=="bt2020nc" && stream["color_range"].toString()=="tv";
            if (!g.hdr10) fail("HDR10 requires limited-range HEVC Main 10 with BT.2020/PQ and static mastering metadata. Use an SDR reference for other sources.");
        }
        const auto sar = stream["sample_aspect_ratio"].toString();
        if (sar.isNotEmpty() && sar != "N/A" && sar != "0:1") {
            const auto r = videoRational(sar.replaceCharacter(':','/'));
            g.sarNumerator = static_cast<int>(r["numerator"]);
            g.sarDenominator = static_cast<int>(r["denominator"]);
        }
        const double square = static_cast<double>(codedWidth) * g.sarNumerator / g.sarDenominator;
        if (square < 1 || square > 8192) fail("Picture aspect exceeds the supported display size.");
        g.squareWidth = juce::roundToInt(square);
        double angle = stream["tags"].hasProperty("rotate") ? videoNumber(stream["tags"]["rotate"],"rotation") : 0.0;
        if (const auto* sides = stream["side_data_list"].getArray()) {
            for (const auto& side : *sides) {
                const auto type = side["side_data_type"].toString();
                if (type.containsIgnoreCase("DOVI") || type.containsIgnoreCase("HDR10+") || (!g.hdr10 && (type.containsIgnoreCase("Mastering display") || type.containsIgnoreCase("Content light"))))
                    fail("Unsupported HDR metadata. Conform an SDR reference before editing.");
                if (type != "Display Matrix") continue;
                angle = videoNumber(side["rotation"],"rotation");
                std::array<double,9> m{};
                const auto rows = juce::StringArray::fromLines(side["displaymatrix"].toString());
                size_t count = 0;
                for (const auto& row : rows) {
                    if (!row.containsChar(':')) continue;
                    const auto values = juce::StringArray::fromTokens(row.fromFirstOccurrenceOf(":",false,false)," \t","");
                    for (const auto& v : values) if (v.isNotEmpty() && count < m.size()) m[count++] = videoNumber(v,"display matrix");
                }
                const double expectedX = -std::min(0.0,codedWidth*m[0])-std::min(0.0,g.codedHeight*m[3]);
                const double expectedY = -std::min(0.0,codedWidth*m[1])-std::min(0.0,g.codedHeight*m[4]);
                const bool ownCanvas = (m[6] == 0 && m[7] == 0) || (m[6] == expectedX && m[7] == expectedY);
                if (count != 9 || !ownCanvas || m[2] != 0 || m[5] != 0 || m[8] != 1073741824.0
                    || m[0]*m[4]-m[1]*m[3] != 65536.0*65536.0
                    || m[0]*m[0]+m[1]*m[1] != 65536.0*65536.0 || m[3]*m[3]+m[4]*m[4] != 65536.0*65536.0
                    || m[0]*m[3]+m[1]*m[4] != 0.0)
                    fail("This picture uses a mirrored, translated or non-orthogonal display matrix. Conform a reference copy first.");
            }
        }
        if (std::abs(angle) > 360 || std::abs(angle-90.0*std::round(angle/90.0)) > .001)
            fail(juce::String::fromUTF8("Only 0°, 90°, 180° and 270° picture orientation are supported."));
        g.rotation = (juce::roundToInt(angle/90.0)*90+360)%360;
        g.fieldOrder = stream["field_order"].toString();
        if (g.fieldOrder.isEmpty()) g.fieldOrder = "unknown";
        if (!juce::StringArray{"unknown","progressive","tt","bb","tb","bt"}.contains(g.fieldOrder))
            fail("Unknown video field order. Conform a progressive reference copy first.");
        const bool quarterTurn = g.rotation == 90 || g.rotation == 270;
        g.width = quarterTurn ? g.codedHeight : g.squareWidth;
        g.height = quarterTurn ? g.squareWidth : g.codedHeight;
        return g;
    }

    juce::var metadata() const {
        auto out = object();
        put(out,"width",width); put(out,"height",height); put(out,"rotation",rotation);
        put(out,"sarNumerator",sarNumerator); put(out,"sarDenominator",sarDenominator); put(out,"fieldOrder",fieldOrder);
        if (hdr10) put(out,"hdr10",true);
        return out;
    }

    juce::String filters() const {
        juce::String filters;
        if (fieldOrder != "unknown" && fieldOrder != "progressive")
            filters += "bwdif=mode=send_frame:parity=auto:deint=all,";
        if (sarNumerator != sarDenominator) filters += "scale="+juce::String(squareWidth)+":"+juce::String(codedHeight)+",setsar=1,";
        if (rotation == 90) filters += "transpose=cclock,";
        if (rotation == 180) filters += "hflip,vflip,";
        if (rotation == 270) filters += "transpose=clock,";
        return filters + cadenceFilter;
    }

    juce::String previewScale(const juce::String& dimensions, bool jpeg) const {
        return hdr10 ? hdr10PreviewScale(dimensions, jpeg) : "scale=" + dimensions;
    }
};

juce::String hdr10StaticMetadata(const juce::File& file,int stream,const std::atomic<bool>& cancelled) {
    const auto probe=videoProbeExecutable(OpenStudioFFmpeg::findExecutable());
    const auto out=process({probe.getFullPathName(),"-v","quiet","-protocol_whitelist","file,pipe","-select_streams",juce::String(stream),
        "-read_intervals","%+#32","-show_frames","-show_entries","frame_side_data","-of","json",file.getFullPathName()},cancelled,1024*1024,30);
    const auto data=juce::JSON::parse(out.output.toString());
    juce::var mastering, light;
    if (out.exit==0) if (const auto* frames=data["frames"].getArray()) for (const auto& frame:*frames) {
        if (const auto* sides=frame["side_data_list"].getArray()) for (const auto& side:*sides) {
            const auto type=side["side_data_type"].toString();
            if (type.containsIgnoreCase("DOVI") || type.containsIgnoreCase("2094") || type.containsIgnoreCase("HDR10+"))
                fail("Dynamic HDR needs an SDR reference copy.");
            if (type=="Mastering display metadata") mastering=side;
            if (type=="Content light level metadata") light=side;
        }
    }
    auto summary=object();
    for (const auto* key:{"red_x","red_y","green_x","green_y","blue_x","blue_y","white_point_x","white_point_y","min_luminance","max_luminance"}) {
        if (!mastering.hasProperty(key)) fail("HDR10 source is missing its static mastering display metadata.");
        put(summary,key,mastering[key]);
    }
    for (const auto* key:{"max_content","max_average"}) {
        if (!light.hasProperty(key) || static_cast<int>(light[key])<=0) fail("HDR10 source is missing its content light levels.");
        put(summary,key,light[key]);
    }
    return juce::JSON::toString(summary,true);
}

// Thumbnail and monitor request paths share one bounded cache. Old projects
// receive the same native inspection as newly imported files.
VideoDisplayGeometry linkedDisplayGeometry(const juce::File& file, int stream, const std::atomic<bool>& cancelled,
                                          const juce::var& importedStream = {}) {
    struct Entry { juce::File file; juce::int64 bytes, modified; int stream; VideoDisplayGeometry geometry; };
    static juce::CriticalSection mutex;
    static std::deque<Entry> entries;
    const auto bytes = file.getSize(), modified = file.getLastModificationTime().toMilliseconds();
    {
        const juce::ScopedLock lock(mutex);
        for (const auto& e : entries) if (file == e.file && bytes == e.bytes && modified == e.modified && stream == e.stream) return e.geometry;
    }
    auto info = importedStream;
    if (!info.isObject()) {
        const auto probe = videoProbeExecutable(OpenStudioFFmpeg::findExecutable());
        const auto r = process({probe.getFullPathName(),"-v","quiet","-protocol_whitelist","file,pipe","-select_streams",
            juce::String(stream),"-show_streams","-of","json",file.getFullPathName()},cancelled,1024*1024,30);
        info = juce::JSON::parse(r.output.toString())["streams"][0];
        if (r.exit != 0 || info["codec_type"].toString() != "video") fail("Could not inspect linked video geometry.");
    }
    const auto geometry = VideoDisplayGeometry::inspect(info);
    if (geometry.hdr10) {
        if (!Hdr10Container::hasLimitedBt2020Pq(file,info["id"].toString().getHexValue32()))
            fail("HDR10 copy requires explicit BT.2020/PQ color tags in the original MP4 video track.");
        hdr10StaticMetadata(file,stream,cancelled);
    }
    const juce::ScopedLock lock(mutex);
    if (entries.size() >= 64) entries.pop_front();
    entries.push_back({file,bytes,modified,stream,geometry});
    return geometry;
}
