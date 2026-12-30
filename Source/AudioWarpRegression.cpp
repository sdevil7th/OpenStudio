#include "AudioWarp.h"
#include "PlaybackEngine.h"

juce::var AudioWarp::runRegression()
{
    auto* report = new juce::DynamicObject(); juce::Array<juce::var> checks;
    const auto check = [&checks](const char* id, bool pass) { auto* entry = new juce::DynamicObject(); entry->setProperty("id", id); entry->setProperty("pass", pass); checks.add(juce::var(entry)); };
    juce::TemporaryFile source(".wav");
    constexpr double rate = 48000;
    juce::AudioBuffer<float> samples(2, 96000);
    for (int i = 0; i < samples.getNumSamples(); ++i)
    {
        const int phase = i % 12000;
        const float amplitude = phase < 2400 ? 0.2f : 0.005f;
        const float value = amplitude * std::sin(static_cast<float>(i) * 0.057595865f);
        samples.setSample(0, i, value); samples.setSample(1, i, -value);
    }
    juce::WavAudioFormat wav; std::unique_ptr<juce::OutputStream> stream = source.getFile().createOutputStream();
    auto writer = wav.createWriterFor(stream, juce::AudioFormatWriterOptions().withSampleRate(rate).withNumChannels(2).withBitsPerSample(32)
        .withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
    const bool fixture = writer && writer->writeFromAudioSampleBuffer(samples, 0, samples.getNumSamples()); writer.reset();
    check("warp_fixture_created", fixture);
    if (fixture)
    {
        const auto point = [](double input, double output) { auto* p = new juce::DynamicObject(); p->setProperty("source", input); p->setProperty("target", output); return juce::var(p); };
        auto* request = new juce::DynamicObject(); const juce::var requestValue(request);
        request->setProperty("filePath", source.getFile().getFullPathName()); request->setProperty("offset", 0.5); request->setProperty("duration", 1.0);
        request->setProperty("mode", "analyze"); std::atomic<bool> cancelled { false };
        const auto analysis = process(requestValue, cancelled); const auto* transients = analysis["transients"].getArray();
        bool bounded = transients && transients->size() >= 2;
        if (transients) for (const auto& time : *transients) bounded = bounded && static_cast<double>(time) > 0 && static_cast<double>(time) < 1;
        check("warp_range_analysis_stereo_antiphase", static_cast<bool>(analysis["success"]) && bounded);
        request->setProperty("offset", 0.5 + 0.5 / rate); request->setProperty("duration", 1.5 - 0.5 / rate);
        check("warp_fractional_trim_at_file_end", static_cast<bool>(process(requestValue, cancelled)["success"]));
        request->setProperty("offset", 0.5); request->setProperty("duration", 1.0);
        request->setProperty("mode", "render"); request->setProperty("markers", juce::Array<juce::var> { point(0, 0), point(0.4, 0.4), point(1, 1) });
        const auto identity = process(requestValue, cancelled); check("warp_identity_render", static_cast<bool>(identity["success"]) && static_cast<bool>(identity["identity"]));
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        const auto load = [&](const juce::var& result) {
            juce::AudioBuffer<float> buffer;
            const auto path = result["filePath"].toString();
            if (path.isEmpty()) return buffer;
            std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(juce::File(path)));
            if (reader && reader->lengthInSamples < 1000000) { buffer.setSize(static_cast<int>(reader->numChannels), static_cast<int>(reader->lengthInSamples)); reader->read(&buffer, 0, buffer.getNumSamples(), 0, true, true); }
            return buffer;
        };
        const auto exact = load(identity); bool parity = exact.getNumChannels() == 2 && exact.getNumSamples() == 48000;
        if (parity) for (int ch = 0; ch < 2; ++ch) for (int i = 0; i < 48000; ++i) parity = parity && exact.getSample(ch, i) == samples.getSample(ch, i + 24000);
        check("warp_identity_exact_window_samples", parity);
        request->setProperty("markers", juce::Array<juce::var> { point(0, 0), point(0.4, 0.2), point(1, 1.2) });
        const auto rendered = process(requestValue, cancelled); auto warped = load(rendered);
        bool sane = warped.getNumChannels() == 2 && warped.getNumSamples() == 57600;
        if (sane) for (int ch = 0; ch < 2; ++ch) for (int i = 0; i < warped.getNumSamples(); ++i) sane = sane && std::isfinite(warped.getSample(ch, i));
        check("warp_nonuniform_exact_output_geometry", static_cast<bool>(rendered["success"]) && sane);
        check("warp_nonuniform_nonempty_output", sane && warped.getMagnitude(0, warped.getNumSamples()) > 0.01f);
        if (sane)
        {
            PlaybackEngine playback;
            playback.addClip(juce::File(rendered["filePath"].toString()), 0, 1.2, "warp", 0, 0, 0, 0, "warp-clip");
            juce::AudioBuffer<float> block(2, 128); double maximumError = 0;
            for (int start = 0; start < 57600; start += 128)
            {
                const int count = juce::jmin(128, 57600 - start); block.clear();
                playback.fillTrackBuffer("warp", block, static_cast<double>(start) / rate, count, rate);
                for (int ch = 0; ch < 2; ++ch) for (int i = 0; i < count; ++i) maximumError = juce::jmax(maximumError, std::abs(static_cast<double>(block.getSample(ch, i) - warped.getSample(ch, start + i))));
            }
            check("warp_standard_playback_file_parity", maximumError < 1e-5);
        }
        request->setProperty("markers", juce::Array<juce::var> { point(0, 0), point(0.5, 0.8), point(1, 0.6) });
        check("warp_crossed_markers_rejected", !static_cast<bool>(process(requestValue, cancelled)["success"]));
        request->setProperty("markers", juce::Array<juce::var> { point(0, 0), point(1, 10) });
        check("warp_extreme_segment_rejected", !static_cast<bool>(process(requestValue, cancelled)["success"]));
        request->setProperty("offset", 1e300);
        check("warp_out_of_file_window_rejected", !static_cast<bool>(process(requestValue, cancelled)["success"]));
        request->setProperty("offset", 0.5); cancelled.store(true);
        check("warp_cancelled_request", static_cast<bool>(process(requestValue, cancelled)["cancelled"]));
        check("warp_discard_rejects_source_file", !discard(source.getFile().getFullPathName()) && source.getFile().existsAsFile());
        for (const auto& result : { identity, rendered }) if (result["filePath"].toString().isNotEmpty()) check("warp_generated_file_cleanup", discard(result["filePath"].toString()));
    }
    bool passed = true; for (const auto& entry : checks) passed = passed && static_cast<bool>(entry["pass"]);
    report->setProperty("overallPass", passed); report->setProperty("checks", checks);
    report->setProperty("listening", "not_asserted"); report->setProperty("transient_quality", "diagnostic_only"); return report;
}
