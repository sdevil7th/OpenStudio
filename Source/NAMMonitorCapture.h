#pragma once
#include <juce_core/juce_core.h>
#include <array>
#include <algorithm>
#include <vector>

// Synthetic probe only. The callback owns a rolling page. A trigger keeps
// the page and its next 64 blocks, without copying a history at the deadline.
// Adjacent triggers share the page. Banks never wrap onto retained evidence.
class NAMMonitorCapture
{
public:
    static constexpr int frames = 16, tracks = 4;
    using Stereo = std::array<std::array<float, frames>, 2>;
    struct Block
    {
        std::array<Stereo, tracks> wet {};
        Stereo mix {};
        juce::int64 frame = 0;
        unsigned mixed = 0;
        bool engineLate = false, workerLate = false;
    };
    static constexpr size_t before = 64, after = 64, length = before + 1 + after;
    static constexpr size_t limit = 128;
    void prepare(bool enable)
    {
        pages.clear();
        if (enable) pages.resize(limit);
        index = dropped = 0;
    }
    Block* begin(juce::int64 frame) noexcept
    {
        if (index >= pages.size()) return nullptr;
        auto& page = pages[index];
        auto& b = page.blocks[page.count % length];
        b = {};
        b.frame = frame;
        return &b;
    }
    void finish(const float* left, const float* right, bool engineLate, bool workerLate,
                bool control) noexcept
    {
        if (pages.empty()) return;
        if (index >= pages.size())
        {
            if (engineLate || workerLate) ++dropped;
            return;
        }
        auto& page = pages[index];
        auto& b = page.blocks[page.count++ % length];
        std::copy_n(left, frames, b.mix[0].data());
        std::copy_n(right, frames, b.mix[1].data());
        b.engineLate = engineLate;
        b.workerLate = workerLate;
        if (page.stop == 0 && (control || engineLate || workerLate || b.mixed != 15u))
            page.stop = page.count + after;
        if (page.count == page.stop) ++index;
    }

    // Control thread after callback removal. Planar Float32 and an explicit
    // frame index keep a missing contribution distinct from a silent one.
    bool write(const juce::File& csv, juce::DynamicObject& result) const
    {
        if (pages.empty()) return true;
        juce::MemoryOutputStream meta, audio;
        meta << "window,frame,mask,engine_late,worker_late\n";
        int windows = 0;
        for (const auto& page : pages)
        {
            if (page.stop == 0) break;
            const auto first = page.stop > length ? page.stop - length : 0;
            for (auto i = first; i < page.count; ++i)
            {
                const auto& b = page.blocks[i % length];
                meta << windows << "," << b.frame << "," << static_cast<int>(b.mixed)
                     << "," << static_cast<int>(b.engineLate) << "," << static_cast<int>(b.workerLate) << "\n";
                for (const auto& stereo : b.wet) writeStereo(audio, stereo);
                writeStereo(audio, b.mix);
            }
            ++windows;
        }
        const auto stem = csv.getFileNameWithoutExtension() + "-monitor";
        const auto data = csv.getSiblingFile(stem + ".f32");
        const auto fields = csv.getSiblingFile(stem + ".csv");
        const bool saved = windows > 0 && !data.exists() && !fields.exists()
            && data.replaceWithData(audio.getData(), audio.getDataSize())
            && fields.replaceWithData(meta.getData(), meta.getDataSize());
        result.setProperty("monitorWindows", windows);
        result.setProperty("monitorDroppedMarkers", static_cast<juce::int64>(dropped));
        result.setProperty("monitorTraceWritten", saved);
        result.setProperty("monitorTraceScope", "Synthetic only. Each CSV row indexes 5 x 2 x 16 little-endian floats. "
            "Four stereo track sends by input, then stereo engine mix including backing. Mask bits indicate actual sends.");
        return saved;
    }
private:
    static void writeStereo(juce::MemoryOutputStream& destination, const Stereo& stereo)
    {
        for (const auto& channel : stereo)
            for (float sample : channel) destination.writeFloat(sample);
    }
    struct Page
    {
        std::array<Block, length> blocks {};
        size_t count = 0, stop = 0;
    };
    std::vector<Page> pages;
    size_t index = 0, dropped = 0;
};
