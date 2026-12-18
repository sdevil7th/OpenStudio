// Device-free callback contracts; included here to inspect scratch ownership.
juce::var PlaybackEngine::runRealtimeReviewRegression()
{
    juce::Array<juce::var> checks; bool passed = true;
    const auto check = [&](const char* name, bool ok) {
        auto* item = new juce::DynamicObject(); item->setProperty("name", name);
        item->setProperty("pass", ok); checks.add(item); passed = passed && ok;
    };
    const auto root = juce::File::getSpecialLocation(juce::File::tempDirectory)
        .getNonexistentChildFile("openstudio-realtime-review", {}, false);
    root.createDirectory(); const auto file = root.getChildFile("high-rate.wav");
    constexpr int sourceRate = 384000, blockSize = 32768;
    juce::AudioBuffer<float> source(2, sourceRate);
    for (int i = 0; i < sourceRate; ++i) {
        source.setSample(0, i, 0.2f * std::sin(static_cast<float>(i * .003)));
        source.setSample(1, i, -source.getSample(0, i) * .5f);
    }
    {
        juce::WavAudioFormat wav; std::unique_ptr<juce::OutputStream> stream(file.createOutputStream());
        auto writer = wav.createWriterFor(stream, juce::AudioFormatWriterOptions().withSampleRate(sourceRate)
            .withNumChannels(2).withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
        check("fixture_written", writer && writer->writeFromAudioSampleBuffer(source, 0, sourceRate));
    }
    {
        PlaybackEngine large, small;
        for (auto* player : { &large, &small }) {
            player->addClip(file, 0, 0.9, "track", .013, -3, .005, .01, "clip");
            player->setClipGainEnvelope("track", "clip", { {0, .7f}, {.4, .4f}, {.9, .8f} });
        }
        juce::AudioBuffer<float> whole(2, blockSize), part(2, 1024); whole.clear();
        const auto* scratch = large.reusableFileBuffer.getReadPointer(0);
        const auto* pitchScratch = large.pitchShiftWorkBuffer.getReadPointer(0);
        large.fillTrackBuffer("track", whole, 0, blockSize, 48000);
        double maximumError = 0;
        for (int offset = 0; offset < blockSize; offset += 1024) {
            part.clear(); small.fillTrackBuffer("track", part, offset / 48000.0, 1024, 48000);
            for (int ch = 0; ch < 2; ++ch) for (int i = 0; i < 1024; ++i)
                maximumError = juce::jmax(maximumError, std::abs(static_cast<double>(whole.getSample(ch, offset + i) - part.getSample(ch, i))));
        }
        check("high_rate_large_block_partition_parity", maximumError < 1.0e-6 && whole.getMagnitude(0, blockSize) > .01f);
        check("source_scratch_never_grows_in_callback", scratch == large.reusableFileBuffer.getReadPointer(0)
            && pitchScratch == large.pitchShiftWorkBuffer.getReadPointer(0) && large.getFileBufferResizeCount() == 0);
        ClipPitchPreviewData preview; preview.pitchSegments = {{0, 1, 1.25f}};
        large.setClipPitchPreview("clip", preview);
        check("clip_preview_is_prepared_before_callback", large.clipPitchPreviews.at("clip")->prepared);
        part.clear(); large.fillTrackBuffer("track", part, .1, 1024, 48000);
        part.clear(); large.fillTrackBuffer("track", part, .5, 1024, 48000);
        check("clip_preview_seek_keeps_scratch_capacity", large.getPitchShiftWorkBufferResizeCount() == 0);
        PitchScrubPreviewData scrub; scrub.clipId = "scrub"; scrub.sourceSampleRate = 48000;
        scrub.loopBuffer.setSize(2, 256); scrub.loopBuffer.clear(); scrub.pitchRatio = 1.25f;
        large.setPitchScrubPreview(scrub);
        check("scrub_is_prepared_before_callback", large.pitchScrubStretcherPrepared);
        const auto* scrubScratch = large.pitchScrubInputBuffer.getReadPointer(0);
        large.renderPitchScrubPreview(whole, 48000, 8192);
        check("scrub_variable_callback_keeps_prepared_storage", scrubScratch == large.pitchScrubInputBuffer.getReadPointer(0));
        const auto serviced = large.getPitchScrubPreviewStatus("scrub").mixedCallbackCount;
        large.renderPitchScrubPreview(part, 96000, 16);
        const bool staleFormatRejected = large.getPitchScrubPreviewStatus("scrub").mixedCallbackCount == serviced;
        large.preparePitchScrubPlayback(96000);
        large.renderPitchScrubPreview(part, 96000, 16);
        check("scrub_rate_change_requires_control_preparation", staleFormatRejected
            && large.getPitchScrubPreviewStatus("scrub").mixedCallbackCount == serviced + 1);
        part.clear(); part.setSample(0, 0, .375f);
        large.fillTrackBuffer("track", part, 0, 1025, 48000);
        large.fillTrackBuffer("track", part, 0, 1024, std::numeric_limits<double>::quiet_NaN());
        check("invalid_callback_geometry_leaves_destination_untouched", part.getSample(0, 0) == .375f
            && part.getMagnitude(1, 0, 1024) == 0);
    }
    check("owned_fixture_cleanup", root.isAChildOf(juce::File::getSpecialLocation(juce::File::tempDirectory))
        && root.getFileName().startsWith("openstudio-realtime-review") && root.deleteRecursively());
    auto* report = new juce::DynamicObject(); report->setProperty("checks", checks);
    report->setProperty("overallPass", passed); report->setProperty("audioQuality", "not_asserted");
    return report;
}
