#pragma once
#include "TakeCompBounce.h"

template <typename Check>
void runTakeCompBounceRegression(const juce::File& directory, Check check)
{
    const auto source = directory.getChildFile("comp-source.wav");
    juce::AudioBuffer<float> audio(2, 48000);
    for (int i = 0; i < audio.getNumSamples(); ++i)
    {
        audio.setSample(0, i, i < 4800 ? 0.9f : 0.25f);
        audio.setSample(1, i, i < 4800 ? 0.8f : -0.125f);
    }
    juce::WavAudioFormat wav;
    std::unique_ptr<juce::OutputStream> stream = source.createOutputStream();
    auto writer = wav.createWriterFor(stream, juce::AudioFormatWriterOptions().withSampleRate(48000).withNumChannels(2).withBitsPerSample(32));
    const bool wrote = writer && writer->writeFromAudioSampleBuffer(audio, 0, audio.getNumSamples()); writer.reset();
    check("comp_bounce_source", wrote, "Create an offset-sensitive stereo float source without devices.");
    if (!wrote) return;
    {
        PlaybackEngine repeated(false); repeated.setOfflineSourceReads(true);
        repeated.addClip(source, 0, .25, "comp", .2, 0, 0, 0, "same-item");
        repeated.addClip(source, 0, .25, "comp", .2, 0, 0, 0, "same-item");
        juce::AudioBuffer<float> block(2, 64); block.clear(); repeated.fillTrackBuffer("comp", block, 0, 64, 48000);
        check("comp_repeated_source_publication", repeated.getClipSnapshot().size() == 1
            && std::abs(block.getSample(0, 0) - .25f) < 1e-7f && std::abs(block.getSample(1, 0) + .125f) < 1e-7f,
            "Recalled and synchronised publication of one logical clip must not double its audio.");
    }
    const auto clip = [&](double start, double length, double gain, bool muted, const std::vector<std::pair<double, double>>& knots) {
        auto* item = new juce::DynamicObject(); item->setProperty("filePath", source.getFullPathName());
        item->setProperty("startTime", start); item->setProperty("duration", length); item->setProperty("offset", .2);
        item->setProperty("volumeDB", gain); item->setProperty("muted", muted);
        juce::Array<juce::var> points;
        for (const auto& [time, value] : knots) { auto* point = new juce::DynamicObject(); point->setProperty("time", time); point->setProperty("gain", value); points.add(point); }
        item->setProperty("gainEnvelope", points); return juce::var(item);
    };
    juce::Array<juce::var> clips;
    clips.add(clip(0, .255, 0, false, {{0,1},{.245,1},{.255,0}}));
    clips.add(clip(.245, .26, -6.020599913279624, false, {{0,0},{.01,1},{.25,1},{.26,0}}));
    clips.add(clip(.495, .255, 0, false, {{0,0},{.01,1},{.255,1}}));
    clips.add(clip(0, .75, 12, true, {}));
    auto* request = new juce::DynamicObject(); juce::var input(request);
    request->setProperty("duration", .75); request->setProperty("clips", clips);
    for (const int rate : {44100, 48000, 88200, 96000})
    {
        request->setProperty("sampleRate", rate); std::atomic<bool> cancelled(false);
        const auto result = TakeCompBounce::process(input, cancelled);
        const juce::File output(result["filePath"].toString());
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(output));
        bool exact = static_cast<bool>(result["success"]) && reader && reader->sampleRate == rate && reader->numChannels == 2
            && reader->lengthInSamples == static_cast<juce::int64>(std::llround(.75 * rate));
        float maximumError = 0;
        if (exact)
        {
            juce::AudioBuffer<float> bounced(2, static_cast<int>(reader->lengthInSamples)); reader->read(&bounced, 0, bounced.getNumSamples(), 0, true, true);
            for (int i = 0; i < bounced.getNumSamples(); ++i)
            {
                const double t = static_cast<double>(i) / rate;
                const double middle = juce::jlimit(0.0, 1.0, (t - .245) / .01) * juce::jlimit(0.0, 1.0, (.505 - t) / .01);
                const float gain = static_cast<float>(1.0 - .5 * middle);
                maximumError = juce::jmax(maximumError, std::abs(bounced.getSample(0, i) - .25f * gain), std::abs(bounced.getSample(1, i) + .125f * gain));
            }
        }
        reader.reset();
        check("comp_bounce_pcm_" + juce::String(rate), exact && maximumError < 0.00003f,
              "Dry stereo float bounce preserves source offsets, gain, composed handoffs, muted pieces, rate and exact frame count; quality not asserted.");
        check("comp_bounce_discard_" + juce::String(rate), output.existsAsFile() && TakeCompBounce::discard(output.getFullPathName()), "Only an owned comp output is discarded.");
    }
    const auto before = TakeCompBounce::cacheDirectory().findChildFiles(juce::File::findFiles, false).size();
    std::atomic<bool> cancelled(false);
    const auto stopped = TakeCompBounce::process(input, cancelled, [&](juce::int64 frame) { if (frame > 0) cancelled.store(true); });
    check("comp_bounce_mid_cancel", !static_cast<bool>(stopped["success"]) && static_cast<bool>(stopped["cancelled"])
        && TakeCompBounce::cacheDirectory().findChildFiles(juce::File::findFiles, false).size() == before, "Cancellation after a written block leaves no output or partial file.");
    cancelled.store(false); request->setProperty("duration", 1801);
    const auto invalid = TakeCompBounce::process(input, cancelled);
    check("comp_bounce_invalid", !static_cast<bool>(invalid["success"]) && !TakeCompBounce::discard(source.getFullPathName()) && source.existsAsFile(), "Reject out-of-scope work and protect a non-owned source from discard.");
    request->setProperty("duration", .75); clips.getReference(0).getDynamicObject()->setProperty("offset", 1000); request->setProperty("clips", clips);
    check("comp_bounce_short_source", !static_cast<bool>(TakeCompBounce::process(input, cancelled)["success"]), "Short/missing source ranges fail before publication.");
}
