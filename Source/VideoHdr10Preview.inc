// HDR10 is monitored through a fixed SDR display transform. Keep PQ code
// values in 16-bit RGB until the LUT, then leave ordinary JPEGs in sRGB.
double hdr10Nits(double encoded)
{
    constexpr double m1 = 2610.0 / 16384.0, m2 = 2523.0 / 32.0;
    constexpr double c1 = 3424.0 / 4096.0, c2 = 2413.0 / 128.0, c3 = 2392.0 / 128.0;
    const auto value = std::pow(encoded, 1.0 / m2);
    return 10000.0 * std::pow(std::max(0.0, value - c1) / (c2 - c3 * value), 1.0 / m1);
}

std::array<double, 3> hdr10DisplayRgb(double red, double green, double blue)
{
    // Convert linear Rec.2020 into the Rec.709/sRGB display primaries.
    std::array<double, 3> rgb {
        1.660491 * red - 0.587641 * green - 0.072850 * blue,
       -0.124550 * red + 1.132900 * green - 0.008350 * blue,
       -0.018151 * red - 0.100579 * green + 1.118730 * blue
    };
    const auto luminance = std::max(0.0, 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]);
    const auto shoulder = 100.0 + luminance;
    const auto neutral = luminance / shoulder;
    double saturation = 1.0;
    for (auto& channel : rgb)
    {
        channel /= shoulder;
        // Bring out-of-gamut channels toward the same luminance in linear light.
        if (channel < 0.0) saturation = std::min(saturation, neutral / (neutral - channel));
        if (channel > 1.0) saturation = std::min(saturation, (1.0 - neutral) / (channel - neutral));
    }
    for (auto& channel : rgb)
    {
        const auto light = std::clamp(neutral + saturation * (channel - neutral), 0.0, 1.0);
        channel = light <= 0.0031308 ? 12.92 * light : 1.055 * std::pow(light, 1.0 / 2.4) - 0.055;
    }
    return rgb;
}

// FFmpeg parses the option value and the enclosing filter graph independently.
juce::String hdr10FilterPath(const juce::File& file)
{
    const auto escape = [](const juce::String& text, const juce::String& reserved)
    {
        juce::String result;
        for (const auto c : text)
        {
            if (reserved.containsChar(c)) result += "\\";
            result += juce::String::charToString(c);
        }
        return result;
    };
#if JUCE_WINDOWS
    const auto path = file.getFullPathName().replaceCharacter('\\', '/');
#else
    const auto path = file.getFullPathName();
#endif
    return escape(escape(path, "\\:' \t\r\n"), "\\'[],; \t\r\n");
}

const juce::String& hdr10PreviewLookup()
{
    struct Lookup
    {
        juce::TemporaryFile file { ".cube" };
        juce::String filterPath = hdr10FilterPath(file.getFile());

        Lookup()
        {
            // The denser grid limits color leakage at the sRGB gamut boundary.
            constexpr size_t size = 49;
            std::array<double, size> nits{};
            for (size_t i = 0; i < size; ++i)
                nits[i] = hdr10Nits(static_cast<double>(i) / (size - 1));

            juce::MemoryOutputStream cube(size * size * size * 27 + 48);
            cube << "LUT_3D_SIZE " << static_cast<int>(size) << "\n";
            // Iridas .cube orders the channels with red as the fastest index.
            for (const auto blue : nits)
                for (const auto green : nits)
                    for (const auto red : nits)
                    {
                        const auto rgb = hdr10DisplayRgb(red, green, blue);
                        for (size_t channel = 0; channel < rgb.size(); ++channel)
                        {
                            // Fixed ASCII output avoids a locale's decimal separator.
                            auto encoded = juce::roundToInt(rgb[channel] * 1000000.0);
                            char value[] = "0.000000 ";
                            for (int i = 7; i >= 2; --i)
                            {
                                value[i] = static_cast<char>('0' + encoded % 10);
                                encoded /= 10;
                            }
                            value[0] = static_cast<char>('0' + encoded);
                            value[8] = channel + 1 == rgb.size() ? '\n' : ' ';
                            cube.write(value, 9);
                        }
                    }
            if (!file.getFile().replaceWithData(cube.getData(), cube.getDataSize()))
                fail("Could not prepare the HDR10 preview color transform.");
        }
    };
    static const Lookup lookup;
    return lookup.filterPath;
}

juce::String hdr10PreviewScale(const juce::String& dimensions, bool jpeg)
{
    auto filters = "scale=" + dimensions + ":in_color_matrix=bt2020:in_range=tv:out_range=pc"
        ":flags=bilinear+accurate_rnd+full_chroma_int,format=gbrp16le,lut3d=file=" + hdr10PreviewLookup()
        + ":interp=tetrahedral,setparams=range=full:color_primaries=bt709:color_trc=iec61966-2-1:colorspace=gbr";
    // JFIF decoders expect full-range YCbCr with BT.601 matrix coefficients.
    if (jpeg) filters += ",scale=out_color_matrix=bt601:out_range=pc,format=yuvj444p";
    return filters;
}
