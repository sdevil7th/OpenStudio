// Included by AudioEngine.cpp so the fixture can inspect the host's private
// ownership and scratch-capacity invariants without adding production APIs.
#include "AudioDeviceConfigurationRegression.h"
#include "ReverbSampleSafety.h"
#include "WindowsAsioPlacement.h"

juce::var AudioEngine::runParallelTrackRegression()
{
    class FixtureDevice final : public juce::AudioIODevice
    {
    public:
        explicit FixtureDevice(int block = 512)
            : AudioIODevice("Parallel track fixture", "Offline fixture"), blockSize(block) {}
        juce::StringArray getOutputChannelNames() override { return { "Left", "Right" }; }
        juce::StringArray getInputChannelNames() override
        {
            juce::StringArray names;
            for (int channel = 0; channel < 12; ++channel) names.add("Input " + juce::String(channel + 1));
            return names;
        }
        juce::Array<double> getAvailableSampleRates() override { return { 48000.0 }; }
        juce::Array<int> getAvailableBufferSizes() override { return { blockSize }; }
        int getDefaultBufferSize() override { return blockSize; }
        juce::String open(const juce::BigInteger&, const juce::BigInteger&, double, int) override
        { return "Offline fixture cannot open hardware"; }
        void close() override {}
        bool isOpen() override { return false; }
        void start(juce::AudioIODeviceCallback*) override {}
        void stop() override {}
        bool isPlaying() override { return false; }
        juce::String getLastError() override { return {}; }
        int getCurrentBufferSizeSamples() override { return blockSize; }
        double getCurrentSampleRate() override { return 48000.0; }
        int getCurrentBitDepth() override { return 32; }
        juce::BigInteger getActiveOutputChannels() const override { return juce::BigInteger(3); }
        juce::BigInteger getActiveInputChannels() const override { return juce::BigInteger(4095); }
        int getOutputLatencyInSamples() override { return 0; }
        int getInputLatencyInSamples() override { return 0; }
    private:
        const int blockSize;
    } device;

    juce::Array<juce::var> checks, configurations;
    bool passed = true;
    const auto check = [&](const juce::String& name, bool success, const char* detail,
                           const juce::var& diagnostics = juce::var())
    {
        auto* result = new juce::DynamicObject();
        result->setProperty("name", name);
        result->setProperty("pass", success);
        result->setProperty("detail", detail);
        if (!diagnostics.isVoid()) result->setProperty("diagnostics", diagnostics);
        checks.add(result);
        passed = passed && success;
    };
   #if JUCE_WINDOWS
    {
        // Siblings need not be adjacent. Simulate a single processor group
        // with two independent last-level caches and six cores on each.
        std::vector<SYSTEM_CPU_SET_INFORMATION> topology(24);
        for (size_t i = 0; i < topology.size(); ++i)
        {
            auto& row = topology[i];
            row.Size = sizeof(row);
            row.Type = CpuSetInformation;
            row.CpuSet.LogicalProcessorIndex = static_cast<BYTE>(i);
            row.CpuSet.CoreIndex = static_cast<BYTE>(i % 12);
            row.CpuSet.LastLevelCacheIndex = i % 12 < 6 ? 0 : 1;
        }
        WindowsAsioPlacement::Lanes lanes {};
        const bool distinct = WindowsAsioPlacement::selectLanes(topology, lanes)
            && lanes == WindowsAsioPlacement::Lanes { 8, 9, 10, 11 };
        DWORD_PTR spares = 0;
        auto exact = topology;
        exact.resize(10);
        const bool spareCores = WindowsAsioPlacement::selectLanes(topology, lanes, &spares)
            && lanes == WindowsAsioPlacement::Lanes { 8, 9, 10, 11 }
            && spares == ((DWORD_PTR{1} << 6) | (DWORD_PTR{1} << 7))
            && WindowsAsioPlacement::selectLanes(exact, lanes, &spares)
            && lanes == WindowsAsioPlacement::Lanes { 6, 7, 8, 9 } && spares == 0;
        check("asio_placement_spares", spareCores,
              "Only spare physical cores on the selected cache can cover a busy helper. Four cores leave no fallback.");
        {
            using Policy = WindowsAsioPlacement;
            Policy::Lanes selected {};
            DWORD_PTR unused = 0;
            const bool found = Policy::selectLanes(topology, selected, &unused);
            Policy::replaceHelper(selected, unused, Policy::helperToAvoid("avoid-helper-11"));
            const bool moved = selected == Policy::Lanes { 8, 9, 10, 6 };
            Policy::replaceHelper(selected, unused, 8);
            Policy::replaceHelper(selected, unused, 20);
            Policy::replaceHelper(selected, 0, 9);
            check("asio_single_helper_comparison", found && moved && selected == Policy::Lanes { 8, 9, 10, 6 }
                  && Policy::helperToAvoid("auto") == -1 && Policy::helperToAvoid("flex") == -1
                  && Policy::helperToAvoid("avoid-helper-") == -1 && Policy::helperToAvoid("avoid-helper--1") == -1
                  && Policy::helperToAvoid("avoid-helper-64") == -1 && Policy::helperToAvoid("avoid-helper-1x") == -1,
                  "A named helper alone moves to a spare core. The callback, unknown CPUs and no-spare case stay unchanged.");
        }
        bool skipped = !WindowsAsioPlacement::selectLanes({}, lanes);
        for (int scenario = 0; scenario < 6; ++scenario)
        {
            auto unsupported = topology;
            if (scenario == 0) unsupported[6].CpuSet.EfficiencyClass = 1;
            if (scenario == 1) unsupported[12].CpuSet.Group = 1;
            if (scenario == 2) unsupported[4].CpuSet.Allocated = 1;
            if (scenario == 3) unsupported[4].CpuSet.Parked = 1;
            if (scenario == 4) unsupported.resize(9);
            if (scenario == 5)
                for (auto& row : unsupported) row.CpuSet.LastLevelCacheIndex = 0;
            spares = 1;
            skipped = skipped && !WindowsAsioPlacement::selectLanes(unsupported, lanes, &spares) && spares == 0;
        }
        check("asio_placement_topology", distinct && skipped,
              "Use distinct physical cores away from the boot cache. Leave unsupported and reserved topologies alone.");
    }
   #endif
    {
        // A silent head isolates the delayed engine. The single-call reference
        // does every older spectrum at once. Repeat after a partial reset with
        // uneven input slices that cross multiple ring and IR boundaries.
        using Convolution = juce::dsp::Convolution;
        constexpr int partition = 256, length = 20003, frames = 2 * length + 19;
        juce::AudioBuffer<float> impulse(2, length);
        impulse.clear();
        for (int channel = 0; channel < 2; ++channel)
            for (int i = partition; i < length; ++i)
                impulse.setSample(channel, i, static_cast<float>((i * (37 + channel)) % 41 - 20) * 0.001f);
        Convolution engine(Convolution::NonUniform { partition });
        engine.loadImpulseResponse(std::move(impulse), 48000, Convolution::Stereo::yes,
                                   Convolution::Trim::no, Convolution::Normalise::no);
        engine.prepare({ 48000, partition, 2 });
        const auto render = [&](const std::array<int, 6>& pattern)
        {
            juce::AudioBuffer<float> output(2, frames);
            output.clear();
            for (int i = 0; i < length; i += 73)
            {
                output.setSample(0, i, 0.5f);
                output.setSample(1, i, -0.125f);
            }
            engine.reset();
            size_t step = 0;
            for (int start = 0; start < frames;)
            {
                const auto n = juce::jmin(frames - start, pattern[step++ % pattern.size()]);
                auto block = juce::dsp::AudioBlock<float>(output).getSubBlock(static_cast<size_t>(start), static_cast<size_t>(n));
                engine.process(juce::dsp::ProcessContextReplacing<float>(block));
                start += n;
            }
            return output;
        };
        const auto reference = render({256, 256, 256, 256, 256, 256});
        const auto tiny = render({16, 16, 16, 16, 16, 16});
        const auto split = render({1, 7, 127, 31, 3, 255});
        bool exact = engine.getLatency() == 0 && engine.getCurrentIRSize() == length;
        for (int c = 0; c < 2; ++c)
        {
            const auto* samples = reference.getReadPointer(c);
            exact = exact && std::abs(samples[partition]) > 0.00001f
                && std::memcmp(samples, tiny.getReadPointer(c), frames * sizeof(float)) == 0
                && std::memcmp(samples, split.getReadPointer(c), frames * sizeof(float)) == 0;
        }
        check("cab_delayed_convolution_partition_order", exact,
              "Full partitions, 16-frame and split windows have identical stereo tails after resets and zero added latency.");
    }
    {
        // Each reference processes the matching lane plus a deliberately
        // different neighbour. Require every stage to preserve its own
        // unequal tails when the input lanes rejoin after a single sample.
        enum class Stage { precision, preDiode, diode, distortion };
        juce::MidiBuffer midi;
        bool drivePassed = true;
        for (const auto stage : { Stage::precision, Stage::preDiode, Stage::diode, Stage::distortion })
        for (const int factor : { 2, 4, 8 })
        {
            bool exact = true, distinctTail = false, excited = false;
            const int size = 16 * factor;
            std::array<std::unique_ptr<OpenStudioNAMRack>, 3> racks;
            for (auto& rack : racks)
            {
                rack = std::make_unique<OpenStudioNAMRack>();
                rack->setEmbeddedDriveOversamplingFactor(factor);
                rack->precisionDriveEnabled.store(1);
                rack->chaosEnabled.store(1);
                rack->chaosMix.store(1);
                rack->prepareToPlay(48000.0, 16);
            }
            juce::AudioBuffer<float> input(2, size);
            juce::AudioBuffer<float> outputs(4, size);
            for (int block = 0; block < 24; ++block)
            {
                for (int run = 0; run < 3; ++run)
                {
                    for (int ch = 0; ch < 2; ++ch)
                    for (int frame = 0; frame < size; ++frame)
                    {
                        float x = 0.18f * std::sin(0.037f * static_cast<float>(block * size + frame));
                        if (block == 12 && ch == 1 && frame == size - 1) x += 0.25f;
                        if (run != 0 && ch != run - 1) x -= 0.1f;
                        input.setSample(ch, frame, x);
                    }
                    auto& rack = *racks[static_cast<size_t>(run)];
                    if (block == 6) rack.chaosTone.store(0.83f);
                    if (stage == Stage::precision)
                    {
                        if (block == 6) rack.precisionDriveVoice.store(1);
                        rack.processPrecisionDriveStage(input, midi);
                    }
                    else if (stage == Stage::diode)
                    {
                        if (block == 6)
                        {
                            rack.rackChaos.toneFreq.store(4000.0f);
                            rack.rackChaos.asymmetry.store(-0.23f);
                            rack.rackChaos.drive.store(14.0f);
                        }
                        rack.rackChaos.processBlock(input, midi);
                    }
                    else rack.processChaosStage(input, midi);
                    const auto& result = stage == Stage::preDiode ? rack.chaosPreDiodeBuffer : input;
                    if (run == 0)
                    {
                        outputs.copyFrom(0, 0, result, 0, 0, size);
                        outputs.copyFrom(1, 0, result, 1, 0, size);
                    }
                    else outputs.copyFrom(run + 1, 0, result, run - 1, 0, size);
                }
                const auto& actual = outputs;
                const auto bytes = sizeof(float) * static_cast<size_t>(size);
                for (int ch = 0; ch < 2; ++ch)
                    exact = exact && std::memcmp(actual.getReadPointer(ch),
                        outputs.getReadPointer(ch + 2), bytes) == 0;
                excited = excited || actual.getMagnitude(0, size) > 0.001f;
                if (block == 13)
                    distinctTail = distinctTail || std::memcmp(actual.getReadPointer(0), actual.getReadPointer(1), bytes) != 0;
            }
            drivePassed = drivePassed && exact && excited && distinctTail;
        }
        check("drive_matching_cell_histories", drivePassed,
            "Precision, Screamer, pre-diode, diode and full Distortion preserve independent histories through automation, one-channel impulse and rejoining at 2x/4x/8x.");
    }
    {
        // Two mono instances cannot use the stereo shortcut. Check all warm
        // voices, including the gate counters, across splits and resets.
        bool exact = true, splitTail = false, opened = false;
        for (const bool bass : { false, true })
        {
            NAMFuzz stereo, left, right;
            NAMFuzz::Parameters settings;
            settings.enabled = true;
            settings.bass = bass;
            for (auto* pedal : { &stereo, &left, &right }) pedal->prepare(48000.0, settings);
            const std::array<int, 5> sizes { 16, 1, 7, 128, 31 };
            for (int block = 0; block < 360; ++block)
            {
                const int size = sizes[static_cast<size_t>(block) % sizes.size()];
                juce::AudioBuffer<float> input(2, size);
                std::array<float, 128> excitation {};
                for (int sample = 0; sample < size; ++sample)
                {
                    const float x = block < 220 ? 0.17f * std::sin(0.037f * (block + sample)) : 0.0f;
                    input.setSample(0, sample, x);
                    input.setSample(1, sample, block == 75 && sample == size - 1 ? x - 0.3f : x);
                    excitation[static_cast<size_t>(sample)] = 0.5f + 0.003f * sample;
                }
                settings.voice = (block / 55) % 3;
                settings.tone = block < 70 ? 0.2f : 0.8f;
                settings.enabled = block < 120 || block >= 170;
                for (auto* pedal : { &stereo, &left, &right }) pedal->setParameters(settings);
                juce::AudioBuffer<float> reference;
                reference.makeCopyOf(input);
                stereo.processBlock(input, excitation.data());
                const auto gate = stereo.getGateDiagnostics();
                const auto bytes = sizeof(float) * static_cast<size_t>(size);
                for (size_t ch = 0; ch < 2; ++ch)
                {
                    auto& pedal = ch == 0 ? left : right;
                    auto* lane = reference.getWritePointer(static_cast<int>(ch));
                    juce::AudioBuffer<float> mono(&lane, 1, size);
                    pedal.processBlock(mono, excitation.data());
                    const auto expected = pedal.getGateDiagnostics();
                    exact = exact && std::memcmp(lane, input.getReadPointer(static_cast<int>(ch)), bytes) == 0
                        && gate.open[ch] == expected.open[0] && gate.opens[ch] == expected.opens[0]
                        && gate.closes[ch] == expected.closes[0] && gate.envelope[ch] == expected.envelope[0]
                        && gate.gain[ch] == expected.gain[0];
                    opened = opened || gate.open[ch];
                }
                if (block == 76) splitTail = splitTail || std::memcmp(input.getReadPointer(0), input.getReadPointer(1), bytes) != 0;
            }
        }
        check("fuzz_matching_channel_histories", exact && splitTail && opened,
            "Stereo Fuzz matches two mono pedals through voice, tone, excitation, isolated impulse, tail, bypass and reactivation for guitar and bass.");
    }
    {
        // Split during a profile morph on each possible phase of the 6:1
        // resampler. A single changed input must survive in the wet tail.
        bool exact = true;
        for (int phase = 0; phase < NAMPolyOctaver::resampleFactor; ++phase)
        {
            NAMPolyOctaver stereo, left, right;
            for (auto* pedal : { &stereo, &left, &right })
            {
                pedal->setLevels(0.45f, 0.75f, 0.55f);
                pedal->prepare(48000.0, 128);
            }
            int offset = 0;
            bool splitTail = false;
            std::array<float, 128> gains {}, referenceGains {};
            for (int block = 0; block < 90; ++block)
            {
                const int size = block < 3 ? 64 : block == 3 ? 48 + phase : block == 4 ? 1 : 31;
                juce::AudioBuffer<float> input(2, size);
                for (int frame = 0; frame < size; ++frame)
                {
                    const float x = offset + frame == 74 ? std::numeric_limits<float>::quiet_NaN()
                        : 0.2f * std::sin(0.028f * static_cast<float>(offset + frame));
                    input.setSample(0, frame, x);
                    input.setSample(1, frame, block == 4 ? x + 0.4f : x);
                }
                for (auto* pedal : { &stereo, &left, &right })
                {
                    if (block == 2) pedal->setInstrumentProfile(1);
                    if (block == 9) pedal->setLevels(0.2f, 0.0f, 0.7f);
                    if (block == 51) pedal->setLevels(0.5f, 0.8f, 0.4f);
                }
                juce::AudioBuffer<float> reference;
                reference.makeCopyOf(input);
                stereo.processBlock(input, gains.data());
                const auto bytes = sizeof(float) * static_cast<size_t>(size);
                for (int ch = 0; ch < 2; ++ch)
                {
                    auto* lane = reference.getWritePointer(ch);
                    juce::AudioBuffer<float> mono(&lane, 1, size);
                    (ch == 0 ? left : right).processBlock(mono, referenceGains.data());
                    exact = exact && std::memcmp(lane, input.getReadPointer(ch), bytes) == 0
                        && std::memcmp(gains.data(), referenceGains.data(), bytes) == 0;
                }
                if (block > 4 && std::memcmp(input.getReadPointer(0), input.getReadPointer(1), bytes) != 0)
                    splitTail = true;
                offset += size;
            }
            exact = exact && splitTail && stereo.getDiagnostics().nonFiniteRecoveries == 2;
        }
        check("octaver_matching_channel_histories", exact,
            "Stereo Octaver matches two mono pedals at every split phase across profile ramps, recovery, differing tails, wet voice retirement and excitation metadata.");
    }
    {
        bool exact = true, recovered = false;
        int samplesCompared = 0;
        const std::array<std::array<float, 5>, 3> targets {{
            {{ 1.0f, 0.0f, 0.0f, 0.0f, 0.0f }},
            {{ 0.8f, 0.1f, 0.05f, -0.3f, 0.1f }},
            {{ 0.4f, 0.2f, 0.1f, -0.6f, 0.15f }}
        }};
        for (const int block : { 1, 8, 16, 64 })
        for (const bool stereo : { false, true })
        {
            OpenStudioNAMRack::StableStereoBiquad optimized, reference;
            for (const double rate : { 44100.0, 48000.0, 96000.0, 44100.0 })
            {
                const juce::dsp::ProcessSpec spec { rate, 64, 1 };
                optimized.prepare(spec, 0.001); reference.prepare(spec, 0.001);
                for (int phase = 0; phase < 10; ++phase)
                {
                    // Settle an unchanged target after a completed bank swap,
                    // then re-engage with a different target in phase 9.
                    const auto& target = targets[static_cast<size_t>((phase == 8 ? 7 : phase) % 3)];
                    optimized.requestTarget(target); reference.requestTarget(target);
                    const bool bypassed = phase == 0 || phase == 3 || phase == 4 || phase == 8;
                    // Phase 2 is interrupted mid-transition by bypass. Longer
                    // live phases complete and swap banks before settling.
                    const int length = phase == 2 ? 16 : 512;
                    for (int start = 0; start < length; start += block)
                    {
                        if (bypassed) {
                            optimized.settleRequested();
                            reference.setImmediate(target); // Frozen pre-optimization behavior.
                            // Repeated idle callbacks must keep the already
                            // cleared banks silent without touching their storage.
                            optimized.resetState();
                            optimized.resetState();
                        }
                        if (phase == 6 && start == 0) {
                            optimized.resetState(); reference.resetState();
                        }
                        optimized.beginBlock(); reference.beginBlock();
                        for (int sample = start; sample < juce::jmin(length, start + block); ++sample)
                        {
                            float left = static_cast<float>((sample * 7 + phase) % 19 - 9) * 0.01f;
                            float right = static_cast<float>((sample * 3 + phase) % 13 - 6) * 0.02f;
                            float oldLeft = left, oldRight = right;
                            optimized.processFrame(left, right, stereo, recovered);
                            reference.processFrame(oldLeft, oldRight, stereo, recovered);
                            exact = exact && left == oldLeft && right == oldRight
                                && std::isfinite(left) && std::isfinite(right);
                            ++samplesCompared;
                        }
                        optimized.endBlock(); reference.endBlock();
                        exact = exact && optimized.hasTransitionOrPending() == reference.hasTransitionOrPending();
                    }
                }
            }
        }
        check("nam_bypassed_biquad_settle_exact_parity", exact && !recovered && samplesCompared == 147968,
            "Compare bypass settling with forced coefficient reinstallation through off-state edits, mid-transition bypass, bank swaps, reset and 44.1/48/96/44.1 kHz reprepare at 1/8/16/64 samples in mono/stereo.");
    }
    {
        // Independent reference for the fixed-order implementation. Keep
        // both JUCE histories live across the exact end of the crossfade.
        bool exact = true;
        for (const double rate : { 44100.0, 48000.0, 96000.0 })
        for (const bool stereo : { false, true })
        {
            const juce::dsp::ProcessSpec spec { rate, 16, 1 };
            const std::array<float, 5> first { 0.8f, -0.6f, 0.17f, -1.4f, 0.61f };
            const std::array<float, 5> next { 1.1f, 0.31f, -0.1f, 0.23f, -0.39f };
            OpenStudioNAMRack::StableStereoBiquad band;
            band.prepare(spec, 0.001);
            band.setImmediate(first);
            juce::dsp::IIR::Filter<float> oldFilters[2], newFilters[2];
            const auto prepare = [&] (auto& filters, const auto& target)
            {
                for (auto& filter : filters)
                {
                    *filter.coefficients = std::array<float, 6> {
                        target[0], target[1], target[2], 1.0f, target[3], target[4] };
                    filter.prepare(spec);
                }
            };
            prepare(oldFilters, first);
            prepare(newFilters, next);
            juce::SmoothedValue<float> blend;
            blend.reset(rate, 0.001);
            blend.setCurrentAndTargetValue(0.0f);
            bool recovered = false;
            for (int frame = 0; frame < 512; ++frame)
            {
                if (frame == 32)
                {
                    band.requestTarget(next);
                    blend.setTargetValue(1.0f);
                }
                if (frame % 16 == 0) band.beginBlock();
                float left = static_cast<float>((frame * 13) % 47 - 23) * 0.03f;
                float right = static_cast<float>((frame * 7) % 19 - 9) * 0.04f;
                const bool transitioning = blend.isSmoothing();
                const float mix = blend.getNextValue();
                const auto reference = [&] (int channel, float x)
                {
                    if (frame < 32) return oldFilters[channel].processSample(x);
                    const float b = newFilters[channel].processSample(x);
                    if (!transitioning) return b;
                    const float a = oldFilters[channel].processSample(x);
                    return a + (b - a) * mix;
                };
                const float expectedL = reference(0, left);
                const float expectedR = stereo ? reference(1, right) : right;
                band.processFrame(left, right, stereo, recovered);
                exact = exact && left == expectedL && right == expectedR && !recovered;
                if (frame % 16 == 15) band.endBlock();
            }
            // Send only the left channel past the protection bound. The
            // right channel's delay must survive and the left must clear.
            band.setImmediate({ 1.0f, 128.0f, 0.5f, 0.0f, 0.0f });
            float left = 1.0f, right = 0.125f;
            band.processFrame(left, right, true, recovered);
            left = right = 0.0f;
            band.processFrame(left, right, true, recovered);
            exact = exact && recovered && left == 0.0f && right == 16.0f;
            recovered = false;
            left = right = 0.0f;
            band.processFrame(left, right, true, recovered);
            exact = exact && !recovered && left == 0.0f && right == 0.0625f;
        }
        check("nam_fixed_biquad_juce_parity", exact,
            "Fixed-order rack filters match JUCE sample by sample in mono and stereo through bank transitions at 44.1/48/96 kHz and recover only the affected channel.");
    }
    {
        bool exact = true, finite = true, primed = true, noFirstRedesign = true, scratchInitialised = true;
        bool bypassPrimed = true, noFirstBypassRedesign = true, bypassEditsRedesigned = true;
        bool idleEQBanksPrepared = true;
        // Formerly uninitialised scratch: poison it before reprepare, and on
        // the reference after prepare. Every consumed sample must be overwritten
        // by processing, so touching these pages early cannot change the signal.
        const std::array scratchMembers {
            &OpenStudioNAMRack::workBuffer, &OpenStudioNAMRack::octaverExcitationGainBuffer,
            &OpenStudioNAMRack::namInputBuffer, &OpenStudioNAMRack::namOutputBuffer,
            &OpenStudioNAMRack::namResampledInputBuffer, &OpenStudioNAMRack::namResampledOutputBuffer,
            &OpenStudioNAMRack::namTransitionBuffer, &OpenStudioNAMRack::cabStereoBuffer,
            &OpenStudioNAMRack::cabStereoTransitionBuffer, &OpenStudioNAMRack::dualNAMStagingBuffer,
            &OpenStudioNAMRack::dualNAMDelayedDryBuffer, &OpenStudioNAMRack::ampBypassBuffer,
            &OpenStudioNAMRack::cabDirectBuffer, &OpenStudioNAMRack::liveTransitionBuffer,
            &OpenStudioNAMRack::globalGateGainBuffer, &OpenStudioNAMRack::preEqDryBuffer,
            &OpenStudioNAMRack::graphicEqDryBuffer, &OpenStudioNAMRack::postCabDryBuffer
        };
        const auto poisonScratch = [&scratchMembers](OpenStudioNAMRack& rack) {
            for (const auto member : scratchMembers) {
                auto& scratch = rack.*member;
                for (int channel = 0; channel < scratch.getNumChannels(); ++channel)
                    juce::FloatVectorOperations::fill(scratch.getWritePointer(channel), 0.125f, scratch.getNumSamples());
            }
        };
        int framesCompared = 0;
        for (const int factor : { 2, 4, 8 })
        for (const int profile : { 0, 1 })
        for (const int channels : { 1, 2 })
        {
            auto optimized = std::make_unique<OpenStudioNAMRack>();
            auto reference = std::make_unique<OpenStudioNAMRack>();
            for (const double rate : { 44100.0, 96000.0, 48000.0 })
            {
                for (auto* rack : { optimized.get(), reference.get() })
                {
                    rack->setEmbeddedDriveOversamplingFactor(factor);
                    rack->instrumentProfile.store(static_cast<float>(profile));
                    rack->ampEnabled.store(0); rack->cabEnabled.store(0);
                    rack->precisionDriveEnabled.store(1); rack->precisionDriveDrive.store(0.2f);
                    rack->chaosEnabled.store(0); rack->chaosMix.store(1);
                    rack->setPlayConfigDetails(channels, channels, rate, 64);
                    poisonScratch(*rack);
                    rack->prepareToPlay(rate, 64);
                    idleEQBanksPrepared = idleEQBanksPrepared
                        && !rack->preEqBankNeedsSettle && !rack->graphicEqBankNeedsSettle;
                    for (const auto member : scratchMembers) {
                        const auto& scratch = *rack.*member;
                        for (int channel = 0; channel < scratch.getNumChannels(); ++channel)
                            scratchInitialised = scratchInitialised
                                && scratch.getMagnitude(channel, 0, scratch.getNumSamples()) == 0.0f;
                    }
                }
                poisonScratch(*reference);
                juce::AudioBuffer<float> actual(channels, 64), expected(channels, 64);
                juce::MidiBuffer midi;
                constexpr std::array<int, 4> sizes { 1, 8, 16, 64 };
                for (int block = 0; block < 768; ++block)
                {
                    for (auto* rack : { optimized.get(), reference.get() })
                    {
                        if (block == 1) {
                            rack->precisionDriveDrive.store(0.7f);
                            // An edit after prepare must invalidate the primed
                            // bypass targets before the first audible enable.
                            rack->chaosDrive.store(rack->chaosDrive.load() < 0.5f ? 0.8f : 0.2f);
                        }
                        // Wait beyond the 60 ms release at 96 kHz before
                        // asserting a bypass-only redesign for each edit.
                        if (block == 360) rack->chaosMode.store(rack->chaosMode.load() < 1 ? 2.0f : 0.0f);
                        if (block == 361) rack->chaosDrive.store(rack->chaosDrive.load() < 0.5f ? 0.9f : 0.1f);
                        if (block == 362) rack->chaosTone.store(rack->chaosTone.load() < 0.5f ? 0.9f : 0.1f);
                        if (block == 363) rack->chaosWeight.store(rack->chaosWeight.load() < 0.5f ? 0.9f : 0.1f);
                        if (block == 364) rack->instrumentProfile.store(1.0f - rack->instrumentProfile.load());
                        if (block == 2 || block == 500) rack->chaosEnabled.store(1);
                        if (block == 96) rack->chaosEnabled.store(0);
                        if (block == 10 || block == 500) {
                            rack->preEqEnabled.store(1); rack->eqEnabled.store(1);
                            rack->preEq250Db.store(1.5f); rack->eq500Db.store(-1.5f);
                        }
                        if (block == 20) { rack->preEqHPFHz.store(80); rack->eqLPFHz.store(10000); }
                        if (block == 21) { rack->preEqHPFHz.store(0); rack->eqLPFHz.store(24000); }
                        if (block == 100) { rack->preEqEnabled.store(0); rack->eqEnabled.store(0); }
                        if (block == 400) { rack->preEq250Db.store(-2); rack->eq500Db.store(2); }
                        if (block == 400) { rack->chaosMode.store(2); rack->chaosTone.store(0.9f); }
                        if (block == 650) rack->reset();
                    }
                    const auto designsBefore = optimized->diagnosticPrecisionDriveCoefficientDesignCount.load();
                    const auto bypassDesignsBefore = optimized->diagnosticChaosBypassDesignCount.load();
                    if (block == 0 || block == 650)
                        bypassPrimed = bypassPrimed && optimized->chaosBypassCoefficientCache.valid;
                    if (block == 0 || block == 650)
                        primed = primed && optimized->precisionDriveCoefficientCache.valid;
                    // Reference uses the former first-block full redesign. It
                    // also repeats the former bypass-history clears, independent
                    // of the optimized dirty-state decision.
                    reference->invalidateEmbeddedDriveCoefficientCaches();
                    // Frozen traversal behavior: the reference still visits
                    // every EQ band at each inaudible bypass boundary.
                    reference->preEqBankNeedsSettle = true;
                    reference->graphicEqBankNeedsSettle = true;
                    if (reference->chaosEnabled.load() < 0.5f
                        && ! reference->smoothedChaosPower.isSmoothing()
                        && reference->smoothedChaosPower.getCurrentValue() == 0.0f)
                    {
                        reference->chaosPreLowState.fill(0.0f);
                        reference->chaosWeightLowState.fill(0.0f);
                        reference->chaosCell1LowState.fill(0.0f);
                        reference->chaosCell2LowState.fill(0.0f);
                        reference->chaosPrimaryADAAInputState.fill(0.0f);
                        reference->chaosFirmADAAInputState.fill(0.0f);
                        reference->chaosCompressionADAAInputState.fill(0.0f);
                        reference->chaosPrimaryADAAStatePrimed.fill(false);
                        reference->chaosFirmADAAStatePrimed.fill(false);
                        reference->chaosCompressionADAAStatePrimed.fill(false);
                        reference->chaosPresenceLowState.fill(0.0f);
                        reference->chaosBodyLowState.fill(0.0f);
                        reference->chaosBodyHighState.fill(0.0f);
                        reference->chaosAttackLowState.fill(0.0f);
                        reference->chaosAttackHighState.fill(0.0f);
                        reference->chaosHarshLowState.fill(0.0f);
                        reference->chaosHarshHighState.fill(0.0f);
                        reference->chaosPostLowState.fill(0.0f);
                        reference->chaosBassDryLowState.fill(0.0f);
                        reference->chaosBassWetLowState.fill(0.0f);
                        reference->chaosDcInputState.fill(0.0f);
                        reference->chaosDcOutputState.fill(0.0f);
                    }
                    const int count = sizes[static_cast<size_t>(block % 4)];
                    actual.setSize(channels, count, false, false, true);
                    expected.setSize(channels, count, false, false, true);
                    for (int channel = 0; channel < channels; ++channel)
                    for (int frame = 0; frame < count; ++frame)
                    {
                        const float input = 0.07f * std::sin(static_cast<float>(block * 64 + frame + channel * 17) * 0.09f);
                        actual.setSample(channel, frame, input); expected.setSample(channel, frame, input);
                    }
                    optimized->processBlock(actual, midi); reference->processBlock(expected, midi);
                    if (block == 0 || block == 650)
                        noFirstRedesign = noFirstRedesign
                            && optimized->diagnosticPrecisionDriveCoefficientDesignCount.load() == designsBefore;
                    if (block == 0 || block == 650)
                        noFirstBypassRedesign = noFirstBypassRedesign
                            && optimized->diagnosticChaosBypassDesignCount.load() == bypassDesignsBefore;
                    if (block == 1 || (block >= 360 && block <= 364))
                        bypassEditsRedesigned = bypassEditsRedesigned
                            && optimized->diagnosticChaosBypassDesignCount.load() == bypassDesignsBefore + 1;
                    for (int channel = 0; channel < channels; ++channel)
                    {
                        exact = exact && std::memcmp(actual.getReadPointer(channel), expected.getReadPointer(channel),
                            static_cast<size_t>(count) * sizeof(float)) == 0;
                        for (int frame = 0; frame < count; ++frame)
                            finite = finite && std::isfinite(actual.getSample(channel, frame));
                    }
                    framesCompared += count;
                }
            }
        }
        auto* evidence = new juce::DynamicObject();
        evidence->setProperty("framesCompared", framesCompared);
        evidence->setProperty("exactOutput", exact); evidence->setProperty("finiteOutput", finite);
        evidence->setProperty("cachePrimed", primed); evidence->setProperty("noFirstRedesign", noFirstRedesign);
        evidence->setProperty("idleEQBanksPrepared", idleEQBanksPrepared);
        evidence->setProperty("bypassCachePrimed", bypassPrimed);
        evidence->setProperty("noFirstBypassRedesign", noFirstBypassRedesign);
        evidence->setProperty("bypassEditsRedesigned", bypassEditsRedesigned);
        evidence->setProperty("preparedScratchInitialised", scratchInitialised);
        evidence->setProperty("poisonedReferenceScratchBuffers", static_cast<int>(scratchMembers.size()));
        check("nam_prepared_scratch_initialisation", scratchInitialised,
            "All eighteen formerly uninitialised scratch buffers are zero across their full reserved channel spans after fresh preparation and poisoned reprepare.");
        check("nam_first_use_and_bypass_exact_parity", exact && finite && primed && noFirstRedesign
            && bypassPrimed && noFirstBypassRedesign && bypassEditsRedesigned && idleEQBanksPrepared,
            "Exact first samples, Drive edits, Distortion engage/retire/each bypass-cache key edited separately/re-engage/reset and 44.1/96/48 kHz reprepare at 2/4/8x in mono/stereo with both profiles; EQ engage, mid-transition bypass, off edits, edge-filter warmth and re-engage versus forced per-band traversal; poisoned reference scratch versus prepared zero scratch, no silent pre-roll.", evidence);
    }
    {
        auto host = std::make_unique<AudioEngine>(DeviceStartup::offline);
        host->masterVolume.store(0.71f);
        host->masterTrimGain.store(1.17f);
        host->cachedMasterPanL.store(0.36f);
        host->cachedMasterPanR.store(0.94f);
        bool exact = true;
        for (const bool hybrid : { false, true })
        for (const bool mono : { false, true })
        for (const int channels : { 1, 2, 4 })
        for (const int frames : { 1, 16, 37 })
        {
            host->masterMono.store(mono);
            juce::AudioBuffer<float> output(channels, frames);
            host->reusableMasterBufferDouble.setSize(channels, frames);
            double expected[4][37] {};
            for (int ch = 0; ch < channels; ++ch)
            {
                const float pan = channels == 1 ? 1.0f : ch == 0 ? 0.36f : ch == 1 ? 0.94f : 1.0f;
                const float gain = 0.71f * 1.17f * pan;
                for (int i = 0; i < frames; ++i)
                {
                    const double value = (i - 19 + ch) / 31.0;
                    host->reusableMasterBufferDouble.setSample(ch, i, value);
                    output.setSample(ch, i, static_cast<float>(value));
                    expected[ch][i] = hybrid ? value * gain : static_cast<float>(value) * gain;
                }
            }
            host->applyMasterGainPanMono(output.getArrayOfWritePointers(), channels, frames, 0.0, hybrid);
            for (int i = 0; i < frames; ++i)
            {
                if (mono && channels >= 2)
                    expected[0][i] = expected[1][i] = (expected[0][i] + expected[1][i]) * 0.5;
                for (int ch = 0; ch < channels; ++ch)
                    exact = exact && output.getSample(ch, i) == static_cast<float>(expected[ch][i]);
            }
        }
        check("constant_master_gain_matches_scalar", exact,
              "Manual volume, trim and pan with mono and multichannel output match scalar Float32 and Hybrid64 mixing at 1, 16 and 37 samples.");
    }
    {
        bool exact = true;
        for (const auto sign : { 0u, 0x80000000u })
        for (std::uint32_t exponent = 0; exponent < 256; ++exponent)
        for (const auto mantissa : { 0u, 1u, 0x3fffffu, 0x400000u, 0x7fffffu })
        {
            const std::uint32_t bits = sign | (exponent << 23) | mantissa;
            float sample;
            std::memcpy(&sample, &bits, sizeof(sample));
            exact = exact && ReverbSampleSafety::isFinite(sample) == std::isfinite(sample);
        }
        check("reverb_finite_classification", exact,
              "Both signs and all exponents agree with isfinite, including signed zero, subnormals, infinities and NaN payloads.");
    }
    for (const int blockSize : { 8, 64 })
    {
        FixtureDevice tinyDevice(blockSize);
        auto engine = std::make_unique<AudioEngine>(DeviceStartup::offline);
        engine->requestedRealtimeWorkers = 0;
        engine->audioDeviceAboutToStart(&tinyDevice);
        const juce::String id = "native-nam-insertion";
        const bool inserted = engine->addTrack(id, "audio") == id
            && engine->addTrackBuiltInFX(id, "OpenStudio NAM Rack", true)
            && engine->addTrackBuiltInFX(id, "OpenStudio NAM Rack", false);
        const auto input = engine->getNAMRackDiagnostics(id, "input", 0);
        const auto output = engine->getNAMRackDiagnostics(id, "track", 0);
        check("native_nam_insert_after_device_start_" + juce::String(blockSize), inserted
                && static_cast<int>(input.getProperty("preparedBlockSize", 0)) == blockSize
                && static_cast<int>(output.getProperty("preparedBlockSize", 0)) == blockSize
                && engine->hardwareCallbackRegistrationCount.load() == 0,
            "The app's built-in insertion route prepares both input and track NAM for the running device size without another device restart; the fixture opens no physical device.");
        engine->audioDeviceStopped();
    }
    {
        // Use the real query and response serialization with a simulated driver.
        // An equal cloned current object must not detach later draft edits from
        // the returned response, and discovery must never apply those edits.
        auto engine = std::make_unique<AudioEngine>(DeviceStartup::offline);
        const juce::String oversamplingTrack = "settings-probe-oversampling";
        bool probeFactorValid = engine->addTrack(oversamplingTrack, "audio") == oversamplingTrack
            && engine->addTrackBuiltInFX(oversamplingTrack, "OpenStudio NAM Rack", false);
        for (const int factor : { 2, 8, 4 })
            probeFactorValid = engine->setProbeNAMRackOversamplingFactor(oversamplingTrack, factor) && probeFactorValid;
        for (const int factor : { 0, 1, 3, 16 })
            probeFactorValid = !engine->setProbeNAMRackOversamplingFactor(oversamplingTrack, factor) && probeFactorValid;
        const auto probeState = engine->getNAMRackDiagnostics(oversamplingTrack, "track", 0);
        check("audio_probe_oversampling_validation", probeFactorValid
                && static_cast<int>(probeState.getProperty("embeddedDriveRequestedOversamplingFactor", 0)) == 4
                && engine->getNAMRackOversamplingFactor() == 4,
            "Offline per-rack requests accept 2/4/8, reject unsupported factors and leave the global preference unchanged.");
        auto& manager = engine->deviceManager;
        juce::Array<juce::AudioIODeviceType*> originalTypes;
        for (auto* type : manager.getAvailableDeviceTypes()) originalTypes.add(type);
        for (auto* type : originalTypes) manager.removeAudioDeviceType(type);
        const juce::String fixtureType = "Settings query fixture";
        manager.addAudioDeviceType(std::make_unique<AudioDeviceConfigurationRegression::Type>(
            fixtureType, false, AudioDeviceConfigurationRegression::OpenMode::normal, false));
        juce::AudioDeviceManager::AudioDeviceSetup initial;
        initial.inputDeviceName = initial.outputDeviceName = "Interface";
        initial.sampleRate = 44100.0;
        initial.bufferSize = 8;
        const auto openError = AudioDeviceConfiguration::apply(manager, fixtureType, initial,
            false, true, [](auto& setup) {
                setup.inputChannels.setRange(0, 2, true);
                setup.outputChannels.setRange(0, 2, true);
                setup.useDefaultInputChannels = setup.useDefaultOutputChannels = false;
            });
        auto* const opened = manager.getCurrentAudioDevice();
        const bool ready = openError.isEmpty() && opened != nullptr;
        check("audio_settings_query_fixture", ready,
            "Only a simulated coupled driver opens at 44100 Hz / 8 samples; physical device types are removed.");
        check("audio_probe_oversampling_rejects_open_device", ready
                && !engine->setProbeNAMRackOversamplingFactor(oversamplingTrack, 8),
            "A per-rack diagnostic oversampling request is refused while any device is open.");
        if (ready)
        {
            engine->refreshAudioDeviceSetupSnapshot(opened);
            const auto applied = engine->getAudioDeviceSetup();
            const auto query = [&](double rate, int block) {
                auto request = applied.getProperty("current", {}).clone();
                request.getDynamicObject()->setProperty("sampleRate", rate);
                request.getDynamicObject()->setProperty("bufferSize", block);
                return juce::JSON::parse(juce::JSON::toString(engine->queryAudioDeviceSetup(request)));
            };
            for (const int block : { 16, 32, 64, 128 })
            {
                const auto response = query(44100.0, block);
                const auto current = response.getProperty("current", {});
                check("audio_settings_query_buffer_" + juce::String(block),
                    response.getProperty("error", {}).toString().isEmpty()
                        && static_cast<int>(current.getProperty("bufferSize", 0)) == block
                        && static_cast<double>(current.getProperty("sampleRate", 0)) == 44100.0,
                    "The serialized native response retains the requested supported buffer before Apply.", response);
            }
            const auto rateResponse = query(48000.0, 8);
            check("audio_settings_query_sample_rate",
                rateResponse.getProperty("error", {}).toString().isEmpty()
                    && static_cast<double>(rateResponse.getProperty("current", {}).getProperty("sampleRate", 0)) == 48000.0
                    && static_cast<int>(rateResponse.getProperty("current", {}).getProperty("bufferSize", 0)) == 8,
                "A same-device sample-rate draft is also published after resolution.", rateResponse);
            const auto afterQueries = engine->getAudioDeviceSetup();
            check("audio_settings_query_preserves_applied_setup",
                afterQueries.getProperty("current", {}) == applied.getProperty("current", {})
                    && manager.getCurrentAudioDevice() == opened
                    && opened->getCurrentBufferSizeSamples() == 8 && opened->getCurrentSampleRate() == 44100.0
                    && engine->hardwareCallbackRegistrationCount.load() == 0,
                "Draft discovery leaves the cached applied setup and simulated running device unchanged.");

            auto unavailable = applied.clone();
            unavailable.getDynamicObject()->setProperty("bufferSizes", juce::Array<juce::var>());
            {
                const juce::ScopedLock lock(engine->audioDeviceSetupSnapshotLock);
                engine->audioDeviceSetupSnapshot = std::move(unavailable);
            }
            const auto failedResponse = query(48000.0, 64);
            check("audio_settings_failed_query_publishes_resolved_draft",
                failedResponse.getProperty("error", {}).toString().isNotEmpty()
                    && failedResponse.getProperty("capabilityStatus", {}).toString() == "unavailable"
                    && static_cast<double>(failedResponse.getProperty("current", {}).getProperty("sampleRate", 0)) == 48000.0
                    && static_cast<int>(failedResponse.getProperty("current", {}).getProperty("bufferSize", -1)) == 0
                    && opened->getCurrentBufferSizeSamples() == 8 && opened->getCurrentSampleRate() == 44100.0,
                "A failed capability query serializes its final draft and leaves the active device untouched.", failedResponse);
        }
    }
    const auto trackId = [](int index) { return "parallel-fixture-" + juce::String(index); };
    const auto createEngine = [&](int trackCount, int workerCount)
    {
        auto engine = std::make_unique<AudioEngine>(DeviceStartup::offline);
        engine->requestedRealtimeWorkers = workerCount;
        engine->audioDeviceAboutToStart(&device);
        bool ready = engine->realtimeTrackExecutor.getWorkerCount() == workerCount;
        for (int index = 0; index < trackCount; ++index)
        {
            const auto id = trackId(index);
            const bool added = engine->addTrack(id, "audio") == id
                && engine->addTrackBuiltInFX(id, "OpenStudio NAM Rack", false);
            ready = added && ready;
            if (!added) continue;
            engine->setTrackInputChannels(id, index, 1);
            engine->setTrackRecordArm(id, true);
            engine->setTrackInputMonitoring(id, true);
            engine->setTrackVolume(id, -18.0f);
            auto* rack = dynamic_cast<OpenStudioNAMRack*>(engine->trackMap.at(id)->getTrackFXProcessor(0));
            ready = rack != nullptr && ready;
            if (rack != nullptr)
            {
                // Exercise stateful native processing without loading any user
                // model, IR or preset. This is not model-capacity evidence.
                rack->ampEnabled.store(0.0f);
                rack->cabEnabled.store(0.0f);
                rack->precisionDriveEnabled.store(1.0f);
                rack->precisionDriveVolumeDb.store(0.0f);
                rack->precisionDriveDrive.store(0.2f + 0.025f * static_cast<float>(index));
            }
        }
        check("fixture_" + juce::String(trackCount) + "_tracks_" + juce::String(workerCount) + "_workers",
              ready && engine->getDeviceManager().getCurrentAudioDevice() == nullptr,
              "Real host callback and native NAM processors; the fake device cannot open hardware.");
        return engine;
    };
    constexpr int capacity = 512;
    constexpr float poison = 0.9375f;
    juce::AudioBuffer<float> input(12, capacity), serialOutput(2, capacity), parallelOutput(2, capacity);
    const auto fillInput = [&](int blockIndex)
    {
        for (int channel = 0; channel < input.getNumChannels(); ++channel)
            for (int sample = 0; sample < capacity; ++sample)
                input.setSample(channel, sample, static_cast<float>(0.1 * std::sin(
                    0.017 * (sample + blockIndex * capacity) + 0.29 * channel)));
    };
    constexpr double parityCollectionBudgetMs = 1000.0;
    const auto callback = [&](AudioEngine& engine, juce::AudioBuffer<float>& output, int samples,
                              double collectionBudgetMs = 0.0)
    {
        // Exact-output cases test completed work, independently of shared CI
        // scheduling. Keep real sample rates/block lengths and nominal callback
        // telemetry. Bounds and deliberately late-worker cases use zero here.
        const juce::ScopedValueSetter<double> budget(engine.regressionTrackCollectionBudgetMs, collectionBudgetMs);
        for (int channel = 0; channel < output.getNumChannels(); ++channel)
            juce::FloatVectorOperations::fill(output.getWritePointer(channel), poison, capacity);
        engine.audioDeviceIOCallbackWithContext(input.getArrayOfReadPointers(), input.getNumChannels(),
            output.getArrayOfWritePointers(), output.getNumChannels(), samples, {});
        // Control-side inspection must never race a job which missed its
        // deadline. Production quarantine is checked by the executor tests.
        engine.drainRealtimeTrackExecution();
    };
    const auto exactOutput = [&](int samples)
    {
        for (int channel = 0; channel < 2; ++channel)
            for (int sample = 0; sample < samples; ++sample)
                if (!std::isfinite(serialOutput.getSample(channel, sample))
                    || serialOutput.getSample(channel, sample) != parallelOutput.getSample(channel, sample)) return false;
        return true;
    };

    for (const int trackCount : { 4, 12 })
    {
        auto serial = createEngine(trackCount, 0);
        auto parallel = createEngine(trackCount, trackCount - 1);
        bool exact = true, stateChanges = true, finite = true, suffixPreserved = true;
        int firstMismatchBlock = -1;
        juce::var firstMismatchStats;
        float peak = 0.0f;
        for (int block = 0; block < 40; ++block)
        {
            for (auto* engine : { serial.get(), parallel.get() })
            {
                if (block == 4)
                {
                    engine->setTrackVolume(trackId(0), -12.0f);
                    engine->setTrackPan(trackId(1), -0.35f);
                    engine->setTrackInputChannels(trackId(2), 0, 1);
                }
                if (block == 8)
                {
                    engine->setTrackMute(trackId(1), true);
                    engine->setTrackSolo(trackId(0), true);
                }
                if (block == 12)
                {
                    engine->setTrackMute(trackId(1), false);
                    engine->setTrackSolo(trackId(0), false);
                    engine->setTrackMasterSendEnabled(trackId(trackCount - 1), false);
                    engine->setTrackOutputChannels(trackId(1), 1, 1);
                }
                if (block == 16)
                {
                    engine->setTrackMasterSendEnabled(trackId(trackCount - 1), true);
                    engine->setTrackOutputChannels(trackId(1), 0, 2);
                    engine->setTrackInputChannels(trackId(0), 0, 2);
                }
                if (block == 20)
                {
                    auto* rack = dynamic_cast<OpenStudioNAMRack*>(engine->trackMap.at(trackId(0))->getTrackFXProcessor(0));
                    stateChanges = rack != nullptr && stateChanges;
                    if (rack != nullptr) rack->precisionDriveDrive.store(0.73f);
                }
                if (block == 24) engine->trackMap.at(trackId(1))->bypassTrackFX(0, true);
                if (block == 28) engine->trackMap.at(trackId(1))->bypassTrackFX(0, false);
                if (block == 32) stateChanges = engine->reorderTrack(trackId(0), trackCount - 1) && stateChanges;
                if (block == 36) stateChanges = engine->removeTrack(trackId(trackCount - 1)) && stateChanges;
            }
            fillInput(block);
            callback(*serial, serialOutput, capacity, parityCollectionBudgetMs);
            callback(*parallel, parallelOutput, capacity, parityCollectionBudgetMs);
            const bool blockExact = exactOutput(capacity);
            if (!blockExact && firstMismatchBlock < 0)
            {
                firstMismatchBlock = block;
                firstMismatchStats = parallel->getRealtimeTrackExecutionDiagnostics();
            }
            exact = blockExact && exact;
            peak = juce::jmax(peak, parallelOutput.getMagnitude(0, capacity));
        }
        const auto parityStats = parallel->realtimeTrackExecutor.snapshotStats();
        auto parityDiagnostics = parallel->getRealtimeTrackExecutionDiagnostics();
        parityDiagnostics.getDynamicObject()->setProperty("exactOutput", exact);
        parityDiagnostics.getDynamicObject()->setProperty("stateChanges", stateChanges);
        parityDiagnostics.getDynamicObject()->setProperty("peak", peak);
        parityDiagnostics.getDynamicObject()->setProperty("firstMismatchBlock", firstMismatchBlock);
        parityDiagnostics.getDynamicObject()->setProperty("firstMismatchStats", firstMismatchStats);
        parityDiagnostics.getDynamicObject()->setProperty("collectionBudgetMs", parityCollectionBudgetMs);
        parityDiagnostics.getDynamicObject()->setProperty("timingClassification", "not_asserted; offline completed-work parity only");
        check("serial_parallel_exact_" + juce::String(trackCount), exact && stateChanges && peak > 0.000001f
            && parityStats.batches == 40 && parityStats.completedBatches == 40
            && parityStats.workerJobs > 0 && parityStats.cancelledJobs == 0
            && parallel->parallelTrackRejectedJobs.load() == 0
            && serial->regressionTrackCollectionBudgetMs == 0.0 && parallel->regressionTrackCollectionBudgetMs == 0.0,
            "Forty 512-frame blocks: mono/stereo input, volume/pan, mute/solo, output route, master send, live Drive, bypass, reorder and removal preserve exact serial output.", parityDiagnostics);

        // Small callbacks exercise allocation capacity and buffer bounds. They
        // deliberately retain their real deadline; do not turn a scheduler
        // timing result on this test runner into an audio-quality assertion.
        const auto* snapshot = parallel->realtimeTrackSnapshotForAudio.load();
        std::vector<const float*> scratchBases;
        for (const auto& entry : snapshot->tracks) scratchBases.push_back(entry.work->buffer.getReadPointer(0));
        bool allocationStable = true;
        for (int repeat = 0; repeat < 8; ++repeat)
            for (const int length : { 1, 8, 16, 7, 31, 128, 512 })
            {
                fillInput(40 + repeat);
                callback(*parallel, parallelOutput, length);
                for (int channel = 0; channel < 2; ++channel)
                    for (int sample = 0; sample < capacity; ++sample)
                    {
                        const float value = parallelOutput.getSample(channel, sample);
                        finite = std::isfinite(value) && finite;
                        if (sample >= length) suffixPreserved = value == poison && suffixPreserved;
                    }
                for (size_t index = 0; index < snapshot->tracks.size(); ++index)
                    allocationStable = snapshot->tracks[index].work->buffer.getReadPointer(0) == scratchBases[index]
                        && allocationStable;
            }
        check("variable_callback_bounds_" + juce::String(trackCount), finite && suffixPreserved && allocationStable
            && parallel->audioCallbackTrackBufferResizeCount.load() == 0 && parallel->oversizedAudioCallbackCount.load() == 0,
            "1/7/8/16/31/128/512 active samples remain finite, preserve the output suffix and retain every preallocated track-audio base address; this is not a general heap-allocation assertion.");

        // Connected/non-NAM tracks stay serial while any remaining isolated
        // NAM pair retains its worker batch.
        const auto mixedBlock = [&](int expectedIndependent)
        {
            const auto before = parallel->realtimeTrackExecutor.snapshotStats().batches;
            fillInput(100);
            callback(*parallel, parallelOutput, capacity);
            return parallel->realtimeTrackExecutor.snapshotStats().batches == before + (expectedIndependent > 1 ? 1u : 0u)
                && ProcessorSafety::isFinite(parallelOutput);
        };
        const bool effectAdded = parallel->addTrackBuiltInFX(trackId(0), "OpenStudio EQ", false);
        const bool pluginFallback = effectAdded && mixedBlock(trackCount - 2);
        const bool effectRemoved = effectAdded && parallel->removeTrackFX(trackId(0), 1);
        const int send = parallel->addTrackSend(trackId(0), trackId(1));
        const bool sendFallback = send >= 0 && mixedBlock(trackCount - 3);
        if (send >= 0) parallel->removeTrackSend(trackId(0), send);
        const bool sidechainAdded = parallel->setSidechainSource(trackId(1), 0, trackId(0));
        const bool sidechainFallback = sidechainAdded && mixedBlock(trackCount - 3);
        if (sidechainAdded) parallel->clearSidechainSource(trackId(1), 0);
        check("mixed_graph_native_subset_" + juce::String(trackCount), pluginFallback && effectRemoved
            && sendFallback && sidechainFallback,
            "Non-NAM and connected tracks retain serial processing; two or more remaining isolated NAM tracks still dispatch as a batch.");

        // Real lifecycle methods drain the executor before buffer reprepare.
        parallel->audioDeviceStopped();
        const bool stopped = parallel->pendingParallelSnapshot == nullptr && parallel->realtimeTrackExecutor.isIdle()
            && parallel->realtimeTrackExecutor.getWorkerCount() == 0;
        parallel->audioDeviceAboutToStart(&device);
        const auto beforeRestart = parallel->realtimeTrackExecutor.snapshotStats().completedBatches;
        fillInput(101);
        callback(*parallel, parallelOutput, capacity, parityCollectionBudgetMs);
        check("device_restart_" + juce::String(trackCount), stopped
            && parallel->realtimeTrackExecutor.getWorkerCount() == trackCount - 1
            && parallel->realtimeTrackExecutor.snapshotStats().completedBatches == beforeRestart + 1
            && ProcessorSafety::isFinite(parallelOutput) && parallel->pendingParallelSnapshot == nullptr,
            "Device stop drains and joins helpers; reprepare rebuilds scratch and resumes the eligible graph.");
        configurations.add(parallel->getRealtimeTrackExecutionDiagnostics());
        serial->audioDeviceStopped();
        parallel->audioDeviceStopped();
    }

    // Routing doubles deliberately avoid NAM DSP: the oracle below is plain
    // input + send + external key arithmetic, independent of the refactored
    // host callback. Real NAM DSP parity is covered by the cases above.
    struct PartialContext
    {
        std::atomic<int> workerLane { -1 }, callbackLane { -1 };
        std::atomic<int> callbackBlocks { 0 };
        std::atomic<bool> release { false };
        juce::int64 coordinationDeadline = 0;
    };
    class FixtureNAM final : public OpenStudioNAMRack
    {
    public:
        FixtureNAM(int index, PartialContext* partial = nullptr)
            : lane(index), callbackThread(std::this_thread::get_id()), coordination(partial) {}
        void prepareToPlay(double rate, int size) override
        { setRateAndBufferSizeDetails(rate, size); setLatencySamples(0); }
        void releaseResources() override {}
        void reset() override {}
        double getTailLengthSeconds() const override { return 0.0; }
        void processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi) override
        {
            juce::ignoreUnused(midi);
            const bool onCallback = std::this_thread::get_id() == callbackThread;
            (onCallback ? callbackCalls : workerCalls).fetch_add(1);
            if (coordination == nullptr) return;
            if (onCallback)
            {
                coordination->callbackLane.store(lane);
                while (coordination->workerLane.load() < 0
                    && juce::Time::getHighResolutionTicks() < coordination->coordinationDeadline)
                    std::this_thread::yield();
            }
            else
            {
                coordination->workerLane.store(lane);
                while (!coordination->release.load()) juce::Thread::sleep(1);
            }
            const int block = onCallback ? ++coordination->callbackBlocks : 1;
            const float value = (lane == 0 ? 0.125f : 0.25f) * static_cast<float>(block);
            for (int channel = 0; channel < buffer.getNumChannels(); ++channel)
                juce::FloatVectorOperations::fill(buffer.getWritePointer(channel), value, buffer.getNumSamples());
        }
        std::atomic<int> callbackCalls { 0 }, workerCalls { 0 };
    private:
        const int lane;
        const std::thread::id callbackThread;
        PartialContext* const coordination;
    };
    class FixtureKey final : public OpenStudioEQ
    {
    public:
        FixtureKey() : OpenStudioEQ(true), callbackThread(std::this_thread::get_id()) {}
        void prepareToPlay(double rate, int size) override
        { setRateAndBufferSizeDetails(rate, size); setLatencySamples(0); }
        void releaseResources() override {}
        void reset() override {}
        void processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi) override
        {
            juce::ignoreUnused(midi);
            callbackOnly = callbackOnly && std::this_thread::get_id() == callbackThread;
            validKey = validKey && buffer.getNumChannels() >= 4;
            if (buffer.getNumChannels() < 4) return;
            for (int channel = 0; channel < 2; ++channel)
                for (int sample = 0; sample < buffer.getNumSamples(); ++sample)
                    buffer.setSample(channel, sample, buffer.getSample(channel, sample)
                        + 0.25f * buffer.getSample(channel + 2, sample));
        }
        bool callbackOnly = true, validKey = true;
    private:
        const std::thread::id callbackThread;
    };
    const auto configureUnityTrack = [](TrackProcessor& track)
    {
        track.setVolume(0.0f);
        track.setPanLaw(PanLaw::Linear);
        track.setPan(0.0f);
        track.setDCOffsetRemoval(false);
        track.setChannelStripEQEnabled(false);
        track.setRecordArmed(true);
        track.setInputMonitoring(true);
    };
    for (const auto precision : { ProcessingPrecisionMode::Float32, ProcessingPrecisionMode::Hybrid64 })
    {
        std::array<std::unique_ptr<AudioEngine>, 2> engines;
        std::array<std::array<FixtureNAM*, 4>, 2> native {};
        std::array<FixtureKey*, 2> key {};
        bool ready = true, exact = true, expected = true, subset = true;
        juce::Array<juce::var> scenarioDiagnostics;
        for (size_t index = 0; index < engines.size(); ++index)
        {
            auto& engine = engines[index];
            engine = std::make_unique<AudioEngine>(DeviceStartup::offline);
            engine->processingPrecisionMode = precision;
            engine->requestedRealtimeWorkers = index == 0 ? 0 : 3;
            engine->audioDeviceAboutToStart(&device);
            engine->setPanLaw("linear");
            engine->setMasterVolume(1.0f);
            for (int lane = 0; lane < 4; ++lane)
            {
                const auto id = trackId(lane);
                ready = engine->addTrack(id, "audio") == id && ready;
                auto* track = engine->trackMap.at(id);
                configureUnityTrack(*track);
                engine->setTrackInputChannels(id, lane, 1);
                if (lane == 1)
                {
                    auto effect = std::make_unique<FixtureKey>();
                    key[index] = effect.get();
                    ready = track->addTrackFX(std::move(effect), 48000.0, capacity) && ready;
                }
                else
                {
                    auto effect = std::make_unique<FixtureNAM>(lane);
                    native[index][static_cast<size_t>(lane)] = effect.get();
                    ready = track->addTrackFX(std::move(effect), 48000.0, capacity) && ready;
                }
            }
            engine->setTrackMasterSendEnabled(trackId(0), false);
            const int send = engine->addTrackSend(trackId(0), trackId(1));
            ready = send == 0 && ready;
            engine->setTrackSendLevel(trackId(0), send, 0.5f);
        }
        // Send only, key only, both, then a one-channel hardware output route;
        // repeat all routes while playing as well as while stopped.
        for (int scenario = 0; scenario < 8; ++scenario)
        {
            const int routeScenario = scenario % 4;
            const bool sendEnabled = routeScenario != 1;
            const bool keyEnabled = routeScenario != 0;
            for (auto& engine : engines)
            {
                engine->isPlaying.store(scenario >= 4);
                engine->setTrackSendEnabled(trackId(0), 0, sendEnabled);
                ready = engine->setSidechainSource(trackId(1), 0, keyEnabled ? trackId(0) : juce::String()) && ready;
                engine->setTrackOutputChannels(trackId(1), routeScenario == 3 ? 1 : 0, routeScenario == 3 ? 1 : 2);
            }
            for (int sample = 0; sample < capacity; ++sample)
            {
                input.setSample(0, sample, static_cast<float>(sample % 17 - 8) * 0.013f);
                input.setSample(1, sample, static_cast<float>(sample % 11 - 5) * 0.041f);
                input.setSample(2, sample, static_cast<float>(sample % 13 - 6) * 0.017f);
                input.setSample(3, sample, static_cast<float>(sample % 7 - 3) * 0.031f);
            }
            const auto batchesBefore = engines[1]->realtimeTrackExecutor.snapshotStats().batches;
            callback(*engines[0], serialOutput, capacity, parityCollectionBudgetMs);
            callback(*engines[1], parallelOutput, capacity, parityCollectionBudgetMs);
            exact = exactOutput(capacity) && exact;
            subset = engines[1]->realtimeTrackExecutor.snapshotStats().batches == batchesBefore + 1 && subset;
            auto* scenarioResult = new juce::DynamicObject();
            scenarioResult->setProperty("scenario", scenario);
            scenarioResult->setProperty("serialParallelExact", exactOutput(capacity));
            scenarioResult->setProperty("batchesAdded", static_cast<juce::int64>(engines[1]->realtimeTrackExecutor.snapshotStats().batches - batchesBefore));
            double maximumError = 0.0;
            for (int channel = 0; channel < 2; ++channel)
                for (int sample = 0; sample < capacity; ++sample)
                {
                    // In the one-channel output case the destination's left
                    // sample is routed to device right; the right sample is omitted.
                    const int sendChannel = routeScenario == 3 ? 0 : channel;
                    const float sendPan = sendChannel == 0
                        ? std::cos(juce::MathConstants<float>::pi / 4.0f)
                        : std::sin(juce::MathConstants<float>::pi / 4.0f);
                    float destination = sendEnabled ? input.getSample(0, sample) * (sendPan * 0.5f) : 0.0f;
                    destination += input.getSample(1, sample);
                    if (keyEnabled) destination += 0.25f * input.getSample(0, sample);
                    if (routeScenario == 3 && channel == 0) destination = 0.0f;
                    float sum = destination;
                    if (precision == ProcessingPrecisionMode::Float32)
                    {
                        sum += input.getSample(2, sample);
                        sum += input.getSample(3, sample);
                    }
                    else
                        sum = static_cast<float>(static_cast<double>(destination)
                            + static_cast<double>(input.getSample(2, sample)) + static_cast<double>(input.getSample(3, sample)));
                    const float actual = parallelOutput.getSample(channel, sample);
                    const double error = std::abs(static_cast<double>(actual) - sum);
                    maximumError = juce::jmax(maximumError, error);
                    if (error > 0.0000002 && !scenarioResult->hasProperty("firstMismatchSample"))
                    {
                        scenarioResult->setProperty("firstMismatchChannel", channel);
                        scenarioResult->setProperty("firstMismatchSample", sample);
                        scenarioResult->setProperty("expected", sum);
                        scenarioResult->setProperty("actual", actual);
                    }
                    expected = error <= 0.0000002 && expected;
                }
            scenarioResult->setProperty("maximumError", maximumError);
            scenarioDiagnostics.add(scenarioResult);
        }
        for (size_t index = 0; index < engines.size(); ++index)
        {
            subset = native[index][0]->workerCalls.load() == 0 && native[index][0]->callbackCalls.load() == 8
                && key[index]->callbackOnly && key[index]->validKey && subset;
            engines[index]->audioDeviceStopped();
        }
        auto* diagnostics = new juce::DynamicObject();
        diagnostics->setProperty("ready", ready);
        diagnostics->setProperty("exact", exact);
        diagnostics->setProperty("expected", expected);
        diagnostics->setProperty("subset", subset);
        diagnostics->setProperty("scenarios", scenarioDiagnostics);
        check(precision == ProcessingPrecisionMode::Float32 ? "mixed_routing_float32" : "mixed_routing_hybrid64",
            ready && exact && expected && subset,
            "While stopped and playing, send-only/key-only/combined routes and one-channel output match explicit per-sample arithmetic within 2e-7 and serial output exactly. Connected NAM and the key effect execute only on callback; the isolated NAM pair still dispatches in the mixed graph.", diagnostics);
    }

    {
        PartialContext partial;
        auto engine = std::make_unique<AudioEngine>(DeviceStartup::offline);
        engine->requestedRealtimeWorkers = 1;
        engine->audioDeviceAboutToStart(&device);
        engine->setPanLaw("linear");
        engine->setMasterVolume(1.0f);
        bool ready = true;
        for (int lane = 0; lane < 2; ++lane)
        {
            const auto id = trackId(lane);
            ready = engine->addTrack(id, "audio") == id && ready;
            auto* track = engine->trackMap.at(id);
            configureUnityTrack(*track);
            engine->setTrackInputChannels(id, lane, 1);
            ready = track->addTrackFX(std::make_unique<FixtureNAM>(lane, &partial), 48000.0, capacity) && ready;
        }
        partial.coordinationDeadline = juce::Time::getHighResolutionTicks()
            + juce::Time::getHighResolutionTicksPerSecond() / 4;
        fillInput(0);
        engine->audioDeviceIOCallbackWithContext(input.getArrayOfReadPointers(), input.getNumChannels(),
            parallelOutput.getArrayOfWritePointers(), 2, capacity, {});
        const int completeLane = partial.callbackLane.load();
        bool partialPass = ready && completeLane >= 0 && partial.workerLane.load() >= 0
            && completeLane != partial.workerLane.load() && engine->pendingParallelSnapshot != nullptr;
        const float completeValue = completeLane == 0 ? 0.125f : 0.25f;
        for (int channel = 0; channel < 2; ++channel)
            for (int sample = 0; sample < capacity; ++sample)
                partialPass = parallelOutput.getSample(channel, sample) == completeValue && partialPass;
        const auto batches = engine->realtimeTrackExecutor.snapshotStats().batches;
        bool continued = partialPass;
        for (int block = 2; block <= 3; ++block)
        {
            fillInput(block);
            engine->audioDeviceIOCallbackWithContext(input.getArrayOfReadPointers(), input.getNumChannels(),
                parallelOutput.getArrayOfWritePointers(), 2, capacity, {});
            continued = continued && partial.callbackBlocks.load() == block
                && partial.callbackLane.load() == completeLane && engine->pendingParallelSnapshot != nullptr
                && engine->realtimeTrackExecutor.snapshotStats().batches == batches;
            for (int channel = 0; channel < 2; ++channel)
                for (int sample = 0; sample < capacity; ++sample)
                    continued = continued && parallelOutput.getSample(channel, sample)
                        == completeValue * static_cast<float>(block);
        }
        // Release only after inspecting the partial mix. A later callback may
        // not replay the late lane's old block as fresh output.
        partial.release.store(true);
        engine->drainRealtimeTrackExecution();
        check("reserved_lane_continues_during_worker_quarantine", continued,
            "Two following callbacks deliver distinct fresh output from the reserved lane without dispatching a batch or touching the held worker lane.");
        engine->setTrackRecordArm(trackId(0), false);
        engine->setTrackRecordArm(trackId(1), false);
        engine->setTrackInputMonitoring(trackId(0), false);
        engine->setTrackInputMonitoring(trackId(1), false);
        engine->setTrackMute(trackId(0), true);
        engine->setTrackMute(trackId(1), true);
        callback(*engine, parallelOutput, capacity);
        partialPass = parallelOutput.getMagnitude(0, capacity) == 0.0f
            && engine->pendingParallelSnapshot == nullptr && partialPass;
        check("partial_completed_lane_is_reduced_once", partialPass,
            "A real host callback mixes the exact completed-lane signal while another native-type fixture remains Running. After drain and mute, no late output is replayed in the following callback.");
        engine->audioDeviceStopped();
    }

    {
        // Hold lane 1 past collection. Lanes 2 and 3 must use fresh input
        // while the worker's old scratch and the publication remain pinned.
        PartialContext partial;
        auto engine = std::make_unique<AudioEngine>(DeviceStartup::offline);
        engine->requestedRealtimeWorkers = 3;
        engine->audioDeviceAboutToStart(&device);
        engine->setPanLaw("linear");
        engine->setMasterVolume(1.0f);
        bool fresh = true;
        for (int lane = 0; lane < 4; ++lane)
        {
            const auto id = trackId(lane);
            fresh = engine->addTrack(id, "audio") == id && fresh;
            auto* track = engine->trackMap.at(id);
            configureUnityTrack(*track);
            engine->setTrackInputChannels(id, lane, 1);
            fresh = track->addTrackFX(std::make_unique<FixtureNAM>(lane, lane < 2 ? &partial : nullptr),
                                      48000.0, capacity) && fresh;
        }
        partial.coordinationDeadline = juce::Time::getHighResolutionTicks()
            + juce::Time::getHighResolutionTicksPerSecond() / 4;
        const auto before = engine->realtimeTrackExecutor.snapshotStats().batches;
        for (int block = 0; block < 3; ++block)
        {
            fillInput(block);
            const int frames = block == 0 ? capacity : 16;
           #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            NAMMonitorCapture::Block captured;
            LiveTrackTiming timing;
            timing.monitor = &captured;
            if (block != 0) LiveTrackTiming::current = &timing;
           #endif
            engine->audioDeviceIOCallbackWithContext(input.getArrayOfReadPointers(), input.getNumChannels(),
                parallelOutput.getArrayOfWritePointers(), 2, frames, {});
           #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            LiveTrackTiming::current = nullptr;
            if (block != 0)
                fresh = fresh && captured.mixed == 0b1101 && captured.wet[1] == NAMMonitorCapture::Stereo{};
           #endif
            fresh = fresh && partial.workerLane.load() == 1 && partial.callbackLane.load() == 0
                && engine->pendingParallelSnapshot != nullptr
                && engine->realtimeTrackExecutor.snapshotStats().batches == before + 1;
            for (int i = 0; i < frames; ++i)
            {
                const float expected = 0.125f * static_cast<float>(block + 1)
                    + input.getSample(2, i) + input.getSample(3, i);
                for (int ch = 0; ch < 2; ++ch)
                    fresh = fresh && std::abs(parallelOutput.getSample(ch, i) - expected) < 2.0e-7f;
            }
        }
        partial.release.store(true);
        engine->drainRealtimeTrackExecution();
        check("small_batch_retired_lanes_continue", fresh,
            "One held worker leaves the other three tracks live on fresh input for two 16-frame callbacks without republishing jobs.");
        engine->audioDeviceStopped();
    }

    // Raw recording is taken before the track job, including when another
    // armed track is soloed. Compare decoded PCM rather than WAV metadata.
    const auto recordingDirectory = juce::File::getSpecialLocation(juce::File::tempDirectory)
        .getChildFile("OpenStudio-parallel-recording-" + juce::Uuid().toString());
    bool recordingPass = recordingDirectory.createDirectory().wasOk();
    {
        auto serial = createEngine(4, 0);
        auto parallel = createEngine(4, 3);
        constexpr int recordingBlocks = 8;
        for (auto* engine : { serial.get(), parallel.get() })
        {
            const auto prefix = engine == serial.get() ? "serial-" : "parallel-";
            for (int index = 0; index < 4; ++index)
                recordingPass = engine->audioRecorder.startRecording(trackId(index),
                    recordingDirectory.getChildFile(prefix + juce::String(index) + ".wav"), 48000.0, 1) && recordingPass;
            engine->setTrackSolo(trackId(0), true);
            engine->isRecordMode.store(true);
            engine->isPlaying.store(true);
        }
        for (int block = 0; block < recordingBlocks; ++block)
        {
            fillInput(block);
            callback(*serial, serialOutput, capacity);
            callback(*parallel, parallelOutput, capacity);
        }
        for (auto* engine : { serial.get(), parallel.get() })
        {
            engine->isPlaying.store(false);
            engine->isRecordMode.store(false);
            const auto completed = engine->audioRecorder.stopAllRecordings(48000.0);
            recordingPass = completed.size() == 4 && engine->audioRecorder.getWriteLockMissCount() == 0
                && engine->audioRecorder.getWriterBufferOverflowCount() == 0 && recordingPass;
        }
        juce::WavAudioFormat format;
        for (int index = 0; index < 4; ++index)
        {
            const auto read = [&](const char* prefix)
            {
                auto stream = recordingDirectory.getChildFile(prefix + juce::String(index) + ".wav").createInputStream();
                if (stream == nullptr) return std::unique_ptr<juce::AudioFormatReader>();
                return std::unique_ptr<juce::AudioFormatReader>(format.createReaderFor(
                    stream.release(), true));
            };
            auto serialReader = read("serial-");
            auto parallelReader = read("parallel-");
            const int frames = recordingBlocks * capacity;
            const bool readersValid = serialReader != nullptr && parallelReader != nullptr
                && serialReader->lengthInSamples == frames && parallelReader->lengthInSamples == frames
                && serialReader->numChannels == 1 && parallelReader->numChannels == 1;
            recordingPass = readersValid && recordingPass;
            if (!readersValid) continue;
            juce::AudioBuffer<float> serialTake(1, frames), parallelTake(1, frames);
            recordingPass = serialReader->read(&serialTake, 0, frames, 0, true, false)
                && parallelReader->read(&parallelTake, 0, frames, 0, true, false) && recordingPass;
            for (int frame = 0; frame < frames; ++frame)
            {
                const float expected = static_cast<float>(0.1 * std::sin(0.017 * frame + 0.29 * index));
                recordingPass = serialTake.getSample(0, frame) == parallelTake.getSample(0, frame)
                    && std::abs(parallelTake.getSample(0, frame) - expected) <= 2.0f / 32768.0f && recordingPass;
            }
        }
        serial->audioDeviceStopped();
        parallel->audioDeviceStopped();
    }
    bool controlDrainPass = true;
    for (const int variant : { 0, 1, 2 })
    {
        const bool mixedGraph = variant > 0;
        const bool addIncomingWhilePending = variant == 2;
        bool quarantinePass = true;
        auto* quarantineDiagnostics = new juce::DynamicObject();
        juce::var quarantineDiagnosticValue(quarantineDiagnostics);
        double maximumOutputError = 0.0, maximumRecordingError = 0.0;
        bool ownedScratchIntact = true;
        const int trackCount = mixedGraph ? 6 : 4;
        const juce::String filePrefix = addIncomingWhilePending ? "new-send-quarantine-"
            : mixedGraph ? "mixed-quarantine-" : "quarantine-";
        auto engine = createEngine(trackCount, 1);
        std::array<FixtureNAM*, 2> serialFixtures {};
        int sourceDelay = 0, destinationDelay = 0;
        const auto fixtureSample = [](int channel, int frame)
        {
            return frame < 0 ? 0.0f : static_cast<float>(0.1 * std::sin(0.017 * frame + 0.29 * channel));
        };
        if (mixedGraph)
        {
            engine->setPanLaw("linear");
            engine->setMasterVolume(1.0f);
            for (int lane = 4; lane < trackCount; ++lane)
            {
                auto* track = engine->trackMap.at(trackId(lane));
                configureUnityTrack(*track);
                quarantinePass = engine->removeTrackFX(trackId(lane), 0) && quarantinePass;
                auto effect = std::make_unique<FixtureNAM>(lane);
                serialFixtures[static_cast<size_t>(lane - 4)] = effect.get();
                quarantinePass = track->addTrackFX(std::move(effect), 48000.0, capacity) && quarantinePass;
            }
            engine->setTrackMasterSendEnabled(trackId(4), false);
            const int send = engine->addTrackSend(trackId(4), trackId(5));
            quarantinePass = send >= 0 && quarantinePass;
            if (send >= 0) engine->setTrackSendLevel(trackId(4), send, 0.5f);
            // The retained real NAM processors report their real latency.
            // Preserve the resulting compensation on the routing doubles,
            // but start its history at the configured delay rather than an
            // unrelated live 0 -> delay transition. The oracle below includes
            // both zero-padded delay lines and the recorder's pre-FX position.
            sourceDelay = engine->trackMap.at(trackId(4))->getPDCDelay();
            destinationDelay = engine->trackMap.at(trackId(5))->getPDCDelay();
            engine->trackMap.at(trackId(4))->resetPDCDelayState();
            engine->trackMap.at(trackId(5))->resetPDCDelayState();
        }
        const auto* snapshot = engine->realtimeTrackSnapshotForAudio.load();
        auto* heldTrack = engine->trackMap.at(trackId(0));
        auto* heldRack = dynamic_cast<OpenStudioNAMRack*>(heldTrack->getTrackFXProcessor(0));
        const auto processedBefore = heldRack != nullptr
            ? static_cast<juce::int64>(heldRack->getDiagnosticState().getProperty("processedBlockCount", -1)) : -1;
        quarantinePass = heldRack != nullptr && processedBefore >= 0 && quarantinePass;
        for (size_t index = 0; index < snapshot->tracks.size(); ++index)
        {
            const auto& entry = snapshot->tracks[index];
            entry.work->jobIndex = index < 4 ? static_cast<int>(index) : -1;
            if (index < 4)
                for (int channel = 0; channel < entry.work->buffer.getNumChannels(); ++channel)
                    juce::FloatVectorOperations::fill(entry.work->buffer.getWritePointer(channel), poison, capacity);
        }
        for (int index = 0; index < trackCount; ++index)
            quarantinePass = engine->audioRecorder.startRecording(trackId(index),
                recordingDirectory.getChildFile(filePrefix + juce::String(index) + ".wav"), 48000.0, 1) && quarantinePass;
        engine->isRecordMode.store(true);
        engine->isPlaying.store(true);
        quarantineDiagnostics->setProperty("setupPass", quarantinePass);
        if (mixedGraph)
        {
            quarantineDiagnostics->setProperty("sourcePDCDelay", engine->trackMap.at(trackId(4))->getPDCDelay());
            quarantineDiagnostics->setProperty("destinationPDCDelay", engine->trackMap.at(trackId(5))->getPDCDelay());
        }

        struct HeldJob
        {
            TrackProcessor* track = nullptr;
            std::thread::id callbackThread;
            std::atomic<bool> entered { false }, release { false };
            juce::int64 coordinationDeadline = 0;
            static void run(void* pointer) noexcept
            {
                auto& job = *static_cast<HeldJob*>(pointer);
                if (std::this_thread::get_id() == job.callbackThread)
                {
                    while (!job.entered.load() && juce::Time::getHighResolutionTicks() < job.coordinationDeadline)
                        std::this_thread::yield();
                    return;
                }
                // Fault fixture only: retain exactly the ownership lease an
                // in-flight native job holds, without concurrently editing DSP.
                const juce::ScopedLock lock(job.track->getCallbackLock());
                job.entered.store(true);
                while (!job.release.load()) juce::Thread::sleep(1);
            }
        } held;
        held.track = heldTrack;
        held.callbackThread = std::this_thread::get_id();
        held.coordinationDeadline = juce::Time::getHighResolutionTicks()
            + juce::Time::getHighResolutionTicksPerSecond() / 4;
        std::array<RealtimeTrackExecutor::Job, 4> jobs;
        for (auto& job : jobs) { job.context = &held; job.run = HeldJob::run; }
        engine->realtimeSnapshotAudioReaders.fetch_add(1, std::memory_order_seq_cst);
        engine->pendingParallelSnapshot = snapshot;
        const bool missed = !engine->realtimeTrackExecutor.runBatch(jobs.data(), static_cast<int>(jobs.size()),
            juce::Time::getHighResolutionTicks() + juce::Time::getHighResolutionTicksPerSecond() / 20);
        quarantinePass = held.entered.load() && missed && !engine->realtimeTrackExecutor.isIdle() && quarantinePass;
        quarantineDiagnostics->setProperty("heldJobWitness", held.entered.load() && missed && !engine->realtimeTrackExecutor.isIdle());
        if (addIncomingWhilePending)
        {
            const int send = engine->addTrackSend(trackId(4), trackId(1));
            quarantinePass = send >= 0 && quarantinePass;
            if (send >= 0) engine->setTrackSendLevel(trackId(4), send, 0.25f);
            quarantinePass = engine->realtimeTrackSnapshotForAudio.load() != snapshot && quarantinePass;
        }
        const auto quarantinedBefore = engine->parallelQuarantinedBlocks.load();
        const auto batchesBefore = engine->realtimeTrackExecutor.snapshotStats().batches;
        constexpr int quarantinedCallbacks = 3;
        for (int block = 0; block < quarantinedCallbacks; ++block)
        {
            fillInput(block);
            // Do not use callback(): its control drain intentionally waits for
            // workers, whereas this fixture needs the live quarantine branch.
            engine->audioDeviceIOCallbackWithContext(input.getArrayOfReadPointers(), input.getNumChannels(),
                parallelOutput.getArrayOfWritePointers(), 2, capacity, {});
            quarantinePass = ProcessorSafety::isFinite(parallelOutput) && quarantinePass;
            for (int channel = 0; channel < 2; ++channel)
                for (int sample = 0; sample < capacity; ++sample)
                {
                    const float sendPan = channel == 0 ? std::cos(juce::MathConstants<float>::pi / 4.0f)
                                                       : std::sin(juce::MathConstants<float>::pi / 4.0f);
                    const int frame = block * capacity + sample;
                    const float expected = mixedGraph
                        ? fixtureSample(4, frame - sourceDelay - destinationDelay) * (sendPan * 0.5f)
                            + fixtureSample(5, frame - destinationDelay)
                        : 0.0f;
                    const float actual = parallelOutput.getSample(channel, sample);
                    const double error = std::abs(static_cast<double>(actual) - expected);
                    maximumOutputError = juce::jmax(maximumOutputError, error);
                    if (error > 0.0000002 && !quarantineDiagnostics->hasProperty("firstOutputMismatchSample"))
                    {
                        quarantineDiagnostics->setProperty("firstOutputMismatchBlock", block);
                        quarantineDiagnostics->setProperty("firstOutputMismatchChannel", channel);
                        quarantineDiagnostics->setProperty("firstOutputMismatchSample", sample);
                        quarantineDiagnostics->setProperty("outputExpected", expected);
                        quarantineDiagnostics->setProperty("outputActual", actual);
                    }
                    quarantinePass = error <= 0.0000002
                        && quarantinePass;
                }
            for (size_t index = 0; index < 4; ++index)
            {
                const auto& entry = snapshot->tracks[index];
                for (int channel = 0; channel < entry.work->buffer.getNumChannels(); ++channel)
                    for (int sample = 0; sample < capacity; ++sample)
                        ownedScratchIntact = entry.work->buffer.getSample(channel, sample) == poison && ownedScratchIntact;
            }
        }
        quarantinePass = engine->parallelQuarantinedBlocks.load() == quarantinedBefore + quarantinedCallbacks
            && engine->realtimeTrackExecutor.snapshotStats().batches == batchesBefore
            && heldRack != nullptr
            && static_cast<juce::int64>(heldRack->getDiagnosticState().getProperty("processedBlockCount", -1)) == processedBefore
            && ownedScratchIntact && quarantinePass;
        quarantineDiagnostics->setProperty("ownedScratchIntact", ownedScratchIntact);
        quarantineDiagnostics->setProperty("maximumOutputError", maximumOutputError);
        quarantineDiagnostics->setProperty("newBatches", static_cast<juce::int64>(engine->realtimeTrackExecutor.snapshotStats().batches - batchesBefore));
        if (mixedGraph)
            for (const auto* fixture : serialFixtures)
                quarantinePass = fixture != nullptr && fixture->callbackCalls.load() == quarantinedCallbacks
                    && fixture->workerCalls.load() == 0 && quarantinePass;

        std::atomic<bool> stopEntered { false }, stopFinished { false };
        std::thread stopper([&]
        {
            stopEntered.store(true);
            engine->audioDeviceStopped();
            stopFinished.store(true);
        });
        while (!stopEntered.load()) std::this_thread::yield();
        juce::Thread::sleep(5);
        controlDrainPass = !stopFinished.load() && controlDrainPass;
        held.release.store(true);
        stopper.join();
        controlDrainPass = stopFinished.load() && engine->pendingParallelSnapshot == nullptr
            && engine->realtimeSnapshotAudioReaders.load() == 0 && engine->realtimeTrackExecutor.isIdle()
            && engine->realtimeTrackExecutor.getWorkerCount() == 0 && controlDrainPass;
        engine->isRecordMode.store(false);
        engine->isPlaying.store(false);
        const auto completed = engine->audioRecorder.stopAllRecordings(48000.0);
        quarantinePass = completed.size() == static_cast<size_t>(trackCount) && engine->audioRecorder.getWriteLockMissCount() == 0
            && engine->audioRecorder.getWriterBufferOverflowCount() == 0 && quarantinePass;
        quarantineDiagnostics->setProperty("completedRecordings", static_cast<int>(completed.size()));
        quarantineDiagnostics->setProperty("passBeforeReadingRecordings", quarantinePass);
        juce::WavAudioFormat format;
        for (int index = 0; index < trackCount; ++index)
        {
            auto stream = recordingDirectory.getChildFile(filePrefix + juce::String(index) + ".wav").createInputStream();
            std::unique_ptr<juce::AudioFormatReader> reader(stream != nullptr ? format.createReaderFor(stream.release(), true) : nullptr);
            const int frames = quarantinedCallbacks * capacity;
            const bool valid = reader != nullptr && reader->numChannels == 1 && reader->lengthInSamples == frames;
            quarantinePass = valid && quarantinePass;
            if (!valid) continue;
            juce::AudioBuffer<float> take(1, frames);
            quarantinePass = reader->read(&take, 0, frames, 0, true, false) && quarantinePass;
            for (int frame = 0; frame < frames; ++frame)
            {
                const float expected = fixtureSample(index, frame);
                const float actual = take.getSample(0, frame);
                const double error = std::abs(static_cast<double>(actual) - expected);
                maximumRecordingError = juce::jmax(maximumRecordingError, error);
                if (error > 2.0 / 32768.0 && !quarantineDiagnostics->hasProperty("firstRecordingMismatchFrame"))
                {
                    quarantineDiagnostics->setProperty("firstRecordingMismatchTrack", index);
                    quarantineDiagnostics->setProperty("firstRecordingMismatchFrame", frame);
                    quarantineDiagnostics->setProperty("recordingExpected", expected);
                    quarantineDiagnostics->setProperty("recordingActual", actual);
                }
                quarantinePass = error <= 2.0 / 32768.0 && quarantinePass;
            }
        }
        quarantineDiagnostics->setProperty("maximumRecordingError", maximumRecordingError);
        check(addIncomingWhilePending ? "pending_worker_new_incoming_send_recording"
                : mixedGraph ? "pending_worker_mixed_send_recording" : "pending_worker_quarantine_preserves_raw_recording", quarantinePass,
            addIncomingWhilePending
                ? "A new snapshot adds an unowned source send into an old queued processor. Identity quarantine retains all old owned scratch; monitoring follows the explicit send/PDC oracle while each take contains only its selected hardware input."
                : mixedGraph
                ? "Four retained native owners remain untouched while an unrelated source/send/destination graph processes on callback. Monitoring matches the zero-padded send/PDC oracle; raw takes independently match selected hardware PCM, and no new worker batch is dispatched."
                : "A deliberately held helper retains a track lock and snapshot pin across three real host callbacks; monitoring is silent, DSP counters/scratch remain untouched and all four raw recordings preserve exact frame counts and 16-bit input parity.", quarantineDiagnosticValue);
    }
    check("device_stop_waits_for_pending_worker", controlDrainPass,
        "The real audioDeviceStopped control path cannot finish while the helper owns its track; after release it drains, joins workers and retires the snapshot reader pin.");
    const bool temporaryFilesRemoved = recordingDirectory.deleteRecursively();
    check("raw_recording_serial_parallel", recordingPass,
        "Four armed mono sources retain identical decoded 16-bit PCM and exact frame counts before Drive/pan/solo.");
    check("temporary_recordings_cleaned", temporaryFilesRemoved,
        "The unique temporary fixture directory is removed after readers, writers, worker jobs and engines close.");
    auto* result = new juce::DynamicObject();
    result->setProperty("pass", passed);
    result->setProperty("success", passed);
    result->setProperty("checks", checks);
    result->setProperty("configurations", configurations);
    result->setProperty("scope", "Offline full-host routing, exact 512-frame output, raw recording, scratch bounds and lifecycle contracts. No model/IR resources or physical audio device are opened.");
    result->setProperty("tinyBufferCapacity", "diagnostic_only");
    result->setProperty("audioQuality", "not_asserted");
    return result;
}
