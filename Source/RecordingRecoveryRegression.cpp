#include "RuntimeLocation.h"
#include "RecordingRecoveryRegression.h"
#include "RecordingRecovery.h"
#include "AudioRecorder.h"
#include "OwnedChildProcess.h"
#include "ProjectFileStore.h"
#include "ExpectedWavFailureLog.h"
#include <atomic>
#include <limits>
#include <thread>

namespace
{
// Write the fixture directly so the expected integer samples are independent
// of the JUCE float conversion used by the recording and recovery writers.
bool checkRecoveredPCM16Range(const juce::File& directory)
{
    const auto root = directory.getChildFile("recording-full-pcm16");
    if (!root.createDirectory()) return false;
    const auto journals = root.getChildFile("journals");
    const auto original = root.getChildFile("interrupted.wav");
    constexpr int frames = 65536 + 3; // full range and a partial final block
    juce::MemoryOutputStream encoded;
    encoded.write("RIFF", 4); encoded.writeInt(36); encoded.write("WAVEfmt ", 8);
    encoded.writeInt(16); encoded.writeShort(1); encoded.writeShort(2);
    encoded.writeInt(48000); encoded.writeInt(48000 * 4); encoded.writeShort(4); encoded.writeShort(16);
    encoded.write("data", 4); encoded.writeInt(0); // recording interrupted before finalization
    for (int i = 0; i < frames; ++i)
    {
        encoded.writeShort(static_cast<short>((i & 65535) - 32768));
        encoded.writeShort(static_cast<short>(32767 - (i & 65535)));
    }
    encoded.writeByte(42); // incomplete frame
    if (!original.replaceWithData(encoded.getData(), encoded.getDataSize())) return false;
    juce::String id;
    {
        RecoveryJournal journal(journals);
        auto metadata = juce::JSON::parse(R"({"sampleRate":48000,"channels":2,"status":"recording","writeFault":0})");
        metadata.getDynamicObject()->setProperty("path", original.getFullPathName());
        id = journal.create("recording", metadata);
    }
    if (id.isEmpty()) return false;
    const auto result = RecordingRecovery::repair(id, [] { return true; }, journals);
    const auto path = result.getProperty("repairedPath", "").toString();
    if (path.isEmpty() || static_cast<int>(result.getProperty("ignoredTailBytes", 0)) != 1) return false;
    juce::WavAudioFormat format;
    std::unique_ptr<juce::AudioFormatReader> reader(format.createReaderFor(juce::File(path).createInputStream().release(), true));
    juce::HeapBlock<int> samples(2 * frames);
    int* channels[] = { samples.getData(), samples.getData() + frames };
    if (!reader || reader->numChannels != 2 || reader->bitsPerSample != 16 || reader->lengthInSamples != frames
        || !reader->read(channels, 2, 0, frames, false)) return false;
    for (int i = 0; i < frames; ++i)
        if (channels[0][i] != ((i & 65535) - 32768) * 65536
            || channels[1][i] != (32767 - (i & 65535)) * 65536) return false;
    juce::MemoryBlock retained;
    return original.loadFileAsData(retained) && retained == encoded.getMemoryBlock();
}

// Let PCM reach a real file, then fail only the final WAV header update.
class HeaderFaultStream final : public juce::OutputStream
{
public:
    explicit HeaderFaultStream(const juce::File& file) : output(file) {}
    int failure = 0; // 1: header write, 2: header seek.
    bool write(const void* data, size_t bytes) override
    { return failure != 1 && output.write(data, bytes); }
    void flush() override { output.flush(); }
    juce::int64 getPosition() override { return output.getPosition(); }
    bool setPosition(juce::int64 position) override
    { return failure != 2 && output.setPosition(position); }
private:
    juce::FileOutputStream output;
};

void checkFinalizationRecovery(const juce::File& directory, const std::function<void(const char*, bool)>& check)
{
    for (int fixture = 0; fixture < 5; ++fixture)
    {
        const bool healthy = fixture == 4;
        const bool shortHeader = (fixture % 2) != 0;
        const auto label = juce::String("recording_finalization_") + juce::String(fixture);
        const auto root = directory.getChildFile(label);
        root.createDirectory();
        const auto file = root.getChildFile("take.wav");
        const auto journals = root.getChildFile("journals");
        juce::String id;
        juce::File journalFile;
        auto status = std::make_shared<RecordingWriteStatus>();
        {
            RecoveryJournal journal(journals);
            auto metadata = juce::JSON::parse("{\"sampleRate\":48000,\"channels\":1,\"status\":\"recording\",\"writeFault\":0}");
            metadata.getDynamicObject()->setProperty("path", file.getFullPathName());
            id = journal.create("recording", metadata);
            journalFile = journal.entryFile(id);
            status->journalFile = journalFile;
            status->journalMetadata = juce::JSON::parse(journalFile.loadFileAsString());
            auto faulty = std::make_unique<HeaderFaultStream>(file);
            auto* control = faulty.get();
            std::unique_ptr<juce::OutputStream> stream = std::make_unique<CheckedRecordingStream>(std::move(faulty), status);
            auto* observed = stream.get();
            juce::WavAudioFormat format;
            auto wavWriter = format.createWriterFor(stream, juce::AudioFormatWriterOptions()
                .withSampleRate(48000).withNumChannels(1).withBitsPerSample(16));
            if (!wavWriter) { check("recording_finalization_fixture_writer", false); continue; }
            auto writer = std::make_unique<CheckedRecordingWriter>(std::move(wavWriter), status, observed);
            juce::AudioBuffer<float> samples(1, 128);
            for (int sample = 0; sample < 128; ++sample) samples.setSample(0, sample, 0.125f);
            bool wrote = writer->writeFromAudioSampleBuffer(samples, 0, 128);
            if (shortHeader) wrote = writer->flush() && wrote;
            for (int sample = 0; sample < 128; ++sample) samples.setSample(0, sample, 0.25f);
            wrote = writer->writeFromAudioSampleBuffer(samples, 0, 128) && wrote;
            control->failure = healthy ? 0 : fixture / 2 + 1;
            {
                ExpectedWavFailureLog expectedSeekFailure(control->failure == 2);
                writer.reset();
            }
            check((label + "_pcm_written").toRawUTF8(), wrote && !id.isEmpty());
            const auto saved = juce::JSON::parse(journalFile.loadFileAsString());
            check((label + "_journal_status").toRawUTF8(), status->finished.load()
                && saved.getProperty("status", "").toString() == (healthy ? "finalized" : "recording")
                && (status->fault.load() == RecordingWriteStatus::none) == healthy);
            if (!healthy) journal.markClean(); // Faulted takes must survive even a normal shutdown.
        }
        if (healthy)
        {
            auto tail = file.createOutputStream();
            tail->setPosition(file.getSize());
            tail->writeInt(0); tail->flush(); // A finalized data chunk excludes trailing bytes.
        }
        auto entry = RecoveryJournal::readInactive(id, journals);
        const auto info = RecordingRecovery::inspect(entry);
        check((label + "_all_frames_recoverable").toRawUTF8(), info.getProperty("error", "").toString().isEmpty()
            && static_cast<int>(info.getProperty("recoverableFrames", 0)) == 256);
        if (!healthy)
        {
            // Also handle journals already written with the incorrect terminal status.
            entry.getDynamicObject()->setProperty("status", "finalized");
            check((label + "_faulted_finalized_journal_written").toRawUTF8(), RecoveryJournal::write(journalFile, entry));
        }
        juce::MemoryBlock before, after;
        file.loadFileAsData(before);
        const auto repaired = RecordingRecovery::repair(id, [] { return true; }, journals);
        const auto repairedPath = repaired.getProperty("repairedPath", "").toString();
        bool exact = repaired.getProperty("error", "").toString().isEmpty() && repairedPath.isNotEmpty();
        if (exact)
        {
            juce::WavAudioFormat format;
            std::unique_ptr<juce::AudioFormatReader> reader(format.createReaderFor(new juce::FileInputStream(juce::File(repairedPath)), true));
            juce::AudioBuffer<float> samples(1, 256);
            exact = reader && reader->lengthInSamples == 256 && reader->read(&samples, 0, 256, 0, true, false);
            for (int sample = 0; exact && sample < 256; ++sample)
                exact = samples.getSample(0, sample) == (sample < 128 ? 0.125f : 0.25f);
        }
        file.loadFileAsData(after);
        check((label + "_repair_exact_original_unchanged").toRawUTF8(), exact && before == after);
    }
}
}

int runInterruptedRecordingFixture(const juce::File& root)
{
    if (!root.isDirectory()) return 2;
    AudioRecorder recorder(root.getChildFile("journals"));
    const auto file = root.getChildFile("interrupted.wav");
    if (!recorder.startRecording("interrupted-track", file, 48000, 1)) return 3;
    recorder.setRecordingStartTime("interrupted-track", 2.5);
    juce::AudioBuffer<float> buffer(1, 512);
    for (int sample = 0; sample < 512; ++sample) buffer.setSample(0, sample, 0.125f);
    for (int block = 0; block < 96; ++block)
    {
        recorder.writeBlock("interrupted-track", buffer, 512);
        juce::Thread::sleep(1);
    }
    juce::Thread::sleep(150);
    if (!root.getChildFile("ready").replaceWithText("Terminate this fixture while the take is open")) return 4;
    juce::Thread::sleep(30000); // Parent intentionally terminates only this child.
    return 0;
}

void runRecordingRecoveryRegression(const juce::File& directory, const std::function<void(const char*, bool)>& check)
{
    {
        auto status = std::make_shared<RecordingWriteStatus>();
        std::atomic<int> attempts { 0 };
        RecordingRecoveryWriter recovery([&](RecordingWriteStatus&, bool) {
            return attempts.fetch_add(1) > 0; // First write fails; shutdown retries.
        });
        bool valid = recovery.add(status);
        status->publishRecovery(true);
        status->finished.store(true, std::memory_order_release);
        for (int attempt = 0; attempt < 400 && status->recoveryAttempted.load(std::memory_order_acquire) == 0; ++attempt)
            juce::Thread::sleep(5);
        valid = valid && status->recoveryAttempted.load() == 1 && status->recoveryCompleted.load() == 0;
        const bool drained = recovery.finish();
        check("recording_failed_checkpoint_retries_at_shutdown_without_false_completion",
            valid && drained && attempts.load() == 2 && status->recoveryCompleted.load() == 1);
    }
    {
        const auto root = directory.getChildFile("failed-final-journal");
        const auto journals = root.getChildFile("journals");
        juce::File checkpoint;
        const auto backup = root.getChildFile("checkpoint-backup.json");
        bool valid = false;
        {
            AudioRecorder recorder(journals);
            valid = recorder.startRecording("failed-journal", root.getChildFile("take.wav"), 48000, 1);
            if (valid)
            {
                checkpoint = recorder.activeRecordings.at("failed-journal").writeStatus->journalFile;
                // A directory at the target deterministically rejects atomic
                // checkpoint replacement on every supported platform. Restore
                // the last durable file only after the recorder has shut down.
                valid = checkpoint.moveFileTo(backup) && checkpoint.createDirectory().wasOk();
                juce::AudioBuffer<float> input(1, 32);
                juce::FloatVectorOperations::fill(input.getWritePointer(0), 0.125f, 32);
                recorder.writeBlock("failed-journal", input, 32);
            }
        }
        if (checkpoint != juce::File())
        {
            valid = !checkpoint.getParentDirectory().getParentDirectory().getChildFile("clean").exists() && valid;
            const bool removed = checkpoint.deleteFile(); // Only this fixture's empty directory.
            valid = removed && backup.moveFileTo(checkpoint) && valid;
        }
        const auto available = RecoveryJournal::discover(journals);
        check("recording_failed_final_checkpoint_remains_discoverable_after_shutdown",
            valid && available.isArray() && available.size() == 1
                && available[0]["trackId"].toString() == "failed-journal");
    }
    {
        const auto root = directory.getChildFile("first-input-recovery-origin");
        AudioRecorder recorder(root.getChildFile("journals"));
        bool valid = recorder.startRecording("origin", root.getChildFile("take.wav"), 48000, 1);
        if (valid)
        {
            auto status = recorder.activeRecordings.at("origin").writeStatus;
            juce::AudioBuffer<float> input(1, 16); input.clear();
            recorder.writeBlock("origin", input, 16, 17.25);
            const auto requested = status->recoveryRequested.load(std::memory_order_acquire);
            for (int attempt = 0; attempt < 400 && status->recoveryCompleted.load(std::memory_order_acquire) < requested; ++attempt)
                juce::Thread::sleep(5);
            const auto saved = juce::JSON::parse(status->journalFile.loadFileAsString());
            valid = requested > 0 && status->recoveryCompleted.load(std::memory_order_acquire) >= requested
                && saved["status"].toString() == "recording" && static_cast<double>(saved["startTime"]) == 17.25;
        }
        check("recording_first_input_origin_is_journaled_before_periodic_flush", valid);
    }
    {
        const auto root = directory.getChildFile("journal-stall-does-not-stall-pcm");
        root.createDirectory();
        RecoveryJournal journal(root.getChildFile("journals"));
        auto status = std::make_shared<RecordingWriteStatus>();
        status->file = root.getChildFile("take.wav");
        auto metadata = juce::JSON::parse("{\"sampleRate\":48000,\"channels\":1,\"status\":\"recording\",\"writeFault\":0}");
        metadata.getDynamicObject()->setProperty("path", status->file.getFullPathName());
        const auto id = journal.create("recording", metadata);
        status->journalFile = journal.entryFile(id);
        status->journalMetadata = juce::JSON::parse(status->journalFile.loadFileAsString());
        juce::WaitableEvent entered, release;
        std::atomic<int> publications { 0 };
        RecordingRecoveryWriter recovery([&](RecordingWriteStatus& state, bool finalized) {
            if (publications.fetch_add(1) == 0) { entered.signal(); release.wait(-1); }
            return state.persistRecovery(finalized);
        });
        bool valid = !id.isEmpty() && recovery.add(status);
        juce::TimeSliceThread disk("Journal-stall PCM fixture");
        valid = disk.startThread() && valid;
        std::unique_ptr<juce::OutputStream> stream = std::make_unique<CheckedRecordingStream>(
            std::make_unique<juce::FileOutputStream>(status->file), status);
        auto* checked = stream.get();
        juce::WavAudioFormat format;
        auto wav = format.createWriterFor(stream, juce::AudioFormatWriterOptions()
            .withSampleRate(48000).withNumChannels(1).withBitsPerSample(16));
        if (valid && wav)
        {
            auto writer = std::make_unique<RecordingDiskWriter>(
                std::make_unique<CheckedRecordingWriter>(std::move(wav), status, checked), disk, 8192, 128);
            juce::AudioBuffer<float> block(1, 128);
            juce::FloatVectorOperations::fill(block.getWritePointer(0), 0.125f, 128);
            valid = writer->write(block.getArrayOfReadPointers(), 128) && entered.wait(2000);
            for (int index = 0; index < 32; ++index)
                valid = writer->write(block.getArrayOfReadPointers(), 128) && valid;
            status->journalStartTime.store(7.75);
            status->publishRecovery();
            // Closing PCM must finish while journal publication is deliberately
            // held. If the consumer regresses to synchronous publication this
            // bounded observer releases the fixture and records failure.
            std::atomic<bool> closed { false };
            std::thread closer([&] { writer.reset(); closed.store(true, std::memory_order_release); });
            for (int attempt = 0; attempt < 400 && !closed.load(std::memory_order_acquire); ++attempt)
                juce::Thread::sleep(5);
            valid = closed.load(std::memory_order_acquire) && valid;
            release.signal();
            closer.join();
            valid = status->writtenSamples.load() == 4224 && status->finished.load()
                && status->fault.load() == RecordingWriteStatus::none && valid;
        }
        else valid = false;
        release.signal();
        disk.stopThread(-1);
        recovery.finish();
        const auto saved = juce::JSON::parse(status->journalFile.loadFileAsString());
        std::unique_ptr<juce::AudioFormatReader> reader(format.createReaderFor(status->file.createInputStream().release(), true));
        juce::AudioBuffer<float> recorded(1, 4224);
        bool exact = reader && reader->lengthInSamples == 4224 && reader->read(&recorded, 0, 4224, 0, true, false);
        for (int frame = 0; frame < 4224 && exact; ++frame) exact = recorded.getSample(0, frame) == 0.125f;
        check("recording_stalled_journal_does_not_block_pcm_or_close", valid && exact);
        check("recording_async_journal_coalesces_and_drains_latest_final_state",
            saved["status"].toString() == "finalized" && static_cast<int>(saved["writtenSamples"]) == 4224
            && static_cast<double>(saved["startTime"]) == 7.75
            && status->recoveryRequested.load() == status->recoveryCompleted.load()
            && publications.load() < static_cast<int>(status->recoveryRequested.load()));
    }
    {
        const auto root = directory.getChildFile("buffer-admission");
        AudioRecorder recorder(root.getChildFile("journals"));
        const auto bytes = RecordingBufferPolicy::bytes(96000, 2);
        recorder.bufferPolicy = RecordingBufferPolicy(bytes);
        const auto a = root.getChildFile("a.wav"), b = root.getChildFile("b.wav");
        const auto rejected = recorder.prepareRecordingBatch({ { "a", a, 96000, 2, 0 }, { "b", b, 96000, 2, 0 } });
        check("recording_buffer_budget_rejects_whole_batch_before_file_creation", rejected == 0
            && !a.exists() && !b.exists() && recorder.bufferPolicy.usedBytes() == 0);
        const bool started = recorder.startRecording("a", a, 96000, 2);
        auto pending = recorder.detachRecordings();
        const bool retained = recorder.bufferPolicy.usedBytes() == bytes
            && recorder.prepareRecordingBatch({ { "b", b, 96000, 2, 0 } }) == 0 && !b.exists();
        AudioRecorder::finalizeRecordings(std::move(pending));
        const bool released = recorder.bufferPolicy.usedBytes() == 0;
        const auto prepared = recorder.prepareRecordingBatch({ { "b", b, 96000, 2, 0 } });
        const bool preparedCounts = recorder.bufferPolicy.usedBytes() == bytes;
        recorder.discardPreparedBatch(prepared);
        check("recording_buffer_budget_retains_draining_writers_and_releases_cancelled_preparation",
            started && retained && released && prepared != 0 && preparedCounts && recorder.bufferPolicy.usedBytes() == 0);
    }
    {
        const auto root = directory.getChildFile("storage-pause-resume");
        AudioRecorder recorder(root.getChildFile("journals"));
        recorder.writerThread.stopThread(-1);
        constexpr int frames = 960000; // Ten seconds with the physical PCM consumer stopped.
        const auto file = root.getChildFile("take.wav");
        bool valid = recorder.startRecording("pressure", file, 96000, 2);
        juce::AudioBuffer<float> block(2, 16);
        for (int sample = 0; sample < frames && valid; sample += 16)
        {
            for (int i = 0; i < 16; ++i)
            { block.setSample(0, i, static_cast<float>((sample + i) % 1024) / 4096.0f); block.setSample(1, i, -block.getSample(0, i)); }
            recorder.writeBlock("pressure", block, 16, 2.0 + sample / 96000.0);
        }
        valid &= recorder.getWriterBufferOverflowCount() == 0 && recorder.takeWriteFailures().size() == 0;
        recorder.writerThread.startThread(juce::Thread::Priority::normal);
        const auto completed = recorder.stopAllRecordings(96000);
        juce::WavAudioFormat wav;
        std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(file.createInputStream().release(), true));
        juce::AudioBuffer<float> captured(2, frames);
        valid &= completed.size() == 1 && reader && reader->lengthInSamples == frames
            && reader->read(&captured, 0, frames, 0, true, true) && std::abs(completed[0].startTime - 2.0) < 1.0e-9;
        for (int sample = 0; sample < frames && valid; ++sample)
            valid &= captured.getSample(0, sample) == static_cast<float>(sample % 1024) / 4096.0f
                && captured.getSample(1, sample) == -captured.getSample(0, sample);
        check("recording_storage_stall_finalizes_complete_stereo_pcm_with_source_origin", valid);
    }
    {
        const auto root = directory.getChildFile("capture-clock-lock-gap");
        const auto journals = root.getChildFile("journals");
        bool valid = false;
        {
            AudioRecorder recorder(journals);
            const auto file = root.getChildFile("prefix.wav");
            valid = recorder.startRecording("gap", file, 96000, 1)
                && recorder.startRecording("unaffected", root.getChildFile("unaffected.wav"), 96000, 1);
            if (valid)
            {
                auto status = recorder.activeRecordings.at("gap").writeStatus;
                juce::AudioBuffer<float> block(1, 16); juce::FloatVectorOperations::fill(block.getWritePointer(0), 0.125f, 16);
                recorder.writeBlock("gap", block, 16, 0.0, 0);
                {
                    const juce::ScopedLock held(recorder.writerLock);
                    std::thread missed([&] { recorder.writeBlock("gap", block, 16, 16.0 / 96000, 16); });
                    missed.join();
                }
                block.applyGain(-1.0f);
                recorder.writeBlock("gap", block, 16, 32.0 / 96000, 32);
                recorder.writeBlock("gap", block, 16, 48.0 / 96000, 48);
                recorder.writeBlock("unaffected", block, 16, 0.0, 0);
                const auto warnings = recorder.takeWriteFailures();
                valid &= recorder.getWriteLockMissCount() == 1 && warnings.size() == 1
                    && static_cast<int>(warnings[0]["reason"]) == RecordingWriteStatus::inputGap
                    && status->fault.load() == RecordingWriteStatus::none && status->inputGapSamples.load() == 16
                    && status->droppedSamples.load() == 32;
                const auto takes = recorder.stopAllRecordings(96000);
                recorder.recoveryWriter.finish();
                juce::WavAudioFormat wav;
                std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(file.createInputStream().release(), true));
                juce::AudioBuffer<float> captured(1, 16);
                valid &= takes.size() == 2 && reader && reader->lengthInSamples == 16
                    && reader->read(&captured, 0, 16, 0, true, false);
                for (int sample = 0; sample < 16 && valid; ++sample) valid &= captured.getSample(0, sample) == 0.125f;
                const auto saved = juce::JSON::parse(status->journalFile.loadFileAsString());
                valid &= static_cast<int>(saved["writeFault"]) == RecordingWriteStatus::inputGap
                    && static_cast<int>(saved["inputGapSamples"]) == 16 && static_cast<int>(saved["writtenSamples"]) == 16;
                {
                    auto trailing = file.createOutputStream(); trailing->setPosition(file.getSize()); trailing->writeInt(0); trailing->flush();
                }
                valid &= static_cast<int>(RecordingRecovery::inspect(saved)["recoverableFrames"]) == 16
                    && recorder.takeWriteFailures().size() == 0;
            }
        }
        check("recording_lock_gap_never_splices_later_pcm_and_remains_recoverable",
            valid && RecoveryJournal::discover(journals).size() == 1);
    }
    for (bool rewind : { false, true })
    {
        const auto root = directory.getChildFile(rewind ? "capture-clock-rewind" : "capture-clock-zero-latency-clamp");
        AudioRecorder recorder(root.getChildFile("journals"));
        bool valid = recorder.startRecording("clock", root.getChildFile("take.wav"), 48000, 1);
        juce::AudioBuffer<float> block(1, 16); block.clear();
        for (int i = 0; i < 4; ++i) recorder.writeBlock("clock", block, 16, 0.0, i * 16);
        if (rewind) recorder.writeBlock("clock", block, 16, 0.0, 0);
        const auto takes = recorder.stopAllRecordings(48000);
        const auto warnings = recorder.takeWriteFailures();
        valid &= takes.size() == 1 && std::abs(takes[0].duration * 48000 - 64) < 0.5;
        check(rewind ? "recording_unsegmented_rewind_preserves_prefix" : "recording_input_clock_ignores_clamped_latency_display_time",
            valid && (rewind ? warnings.size() == 1 && static_cast<int>(warnings[0]["reason"]) == RecordingWriteStatus::inputGap
                            : warnings.size() == 0));
    }
    {
        const auto root = directory.getChildFile("capture-generation");
        AudioRecorder recorder(root.getChildFile("journals"));
        const auto oldFile = root.getChildFile("old.wav"), newFile = root.getChildFile("new.wav");
        auto first = recorder.prepareRecordingBatch({ { "track", oldFile, 48000, 1, 0 } });
        bool published = false;
        auto empty = recorder.publishPreparedBatch(first, published, 0, true, 2);
        bool valid = published && !empty;
        juce::AudioBuffer<float> block(1, 16); juce::FloatVectorOperations::fill(block.getWritePointer(0), 0.125f, 16);
        recorder.writeBlock("track", block, 16, 0, 0, 2);
        auto second = recorder.prepareRecordingBatch({ { "track", newFile, 48000, 1, 0 } });
        auto previous = recorder.publishPreparedBatch(second, published, 0, true, 4);
        valid &= published;
        recorder.writeBlock("track", block, 16, 16.0 / 48000, 16, 2); // Old callback arriving after publication.
        recorder.writeBlock("track", block, 16, 16.0 / 48000, 16, 3); // Callback starting during the cursor/owner handoff.
        block.applyGain(-1.0f);
        recorder.writeBlock("track", block, 16, 0, 0, 4);
        recorder.writeBlock("track", block, 16, 16.0 / 48000, 16, 4);
        const auto oldTakes = AudioRecorder::finalizeRecordings(std::move(previous));
        const auto newTakes = recorder.stopAllRecordings(48000);
        juce::WavAudioFormat wav;
        std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(newFile.createInputStream().release(), true));
        juce::AudioBuffer<float> captured(1, 32);
        valid &= oldTakes.size() == 1 && newTakes.size() == 1 && std::abs(oldTakes[0].duration * 48000 - 16) < 0.5
            && reader && reader->lengthInSamples == 32 && reader->read(&captured, 0, 32, 0, true, false)
            && recorder.takeWriteFailures().size() == 0;
        for (int sample = 0; sample < 32 && valid; ++sample) valid &= captured.getSample(0, sample) == -0.125f;
        check("recording_take_generation_rejects_stale_and_mid_publication_callbacks", valid);
    }
    for (const bool pollBeforeStop : { false, true })
    {
        const auto root = directory.getChildFile(pollBeforeStop ? "overflow-live-warning" : "overflow-stop-warning");
        root.createDirectory();
        const auto journals = root.getChildFile("journals");
        const auto file = root.getChildFile("prefix.wav");
        bool valid = true;
        {
            AudioRecorder recorder(journals);
            // A stopped consumer makes the overflow deterministic; no sleeps,
            // disk slowdown or physical interface is needed to force it.
            recorder.writerThread.stopThread(-1);
            valid = recorder.startRecording("overflow", file, 96000, 1)
                && recorder.startRecording("healthy", root.getChildFile("healthy.wav"), 96000, 1);
            if (valid)
            {
                const auto status = recorder.activeRecordings.at("overflow").writeStatus;
                const int capacity = recorder.activeRecordings.at("overflow").threadedWriter->capacitySamples();
                const int acceptedFrames = capacity / 16 * 16;
                juce::AudioBuffer<float> block(1, 16);
                for (int sample = 0; sample < 16; ++sample) block.setSample(0, sample, 0.125f);
                for (int sample = 0; sample < acceptedFrames; sample += 16)
                    recorder.writeBlock("overflow", block, 16, sample / 96000.0);
                recorder.writeBlock("overflow", block, 16, static_cast<double>(acceptedFrames) / 96000.0);
                recorder.writeBlock("overflow", block, 16, (acceptedFrames + 16.0) / 96000.0);
                recorder.writeBlock("healthy", block, 16, 0.0);
                valid = status->failureReason() == RecordingWriteStatus::inputOverflow
                    && status->fault.load() == RecordingWriteStatus::none
                    && status->droppedSamples.load() == 32
                    && recorder.getWriterBufferOverflowCount() == 1;
                const auto oneWarning = [&] {
                    const auto warnings = recorder.takeWriteFailures();
                    return warnings.size() == 1 && warnings[0]["trackId"].toString() == "overflow"
                        && static_cast<int>(warnings[0]["reason"]) == RecordingWriteStatus::inputOverflow;
                };
                if (pollBeforeStop) valid = oneWarning() && valid;
                const auto completed = recorder.stopAllRecordings(96000);
                recorder.recoveryWriter.finish(); // Explicit durable-journal boundary for inspection below.
                valid = completed.size() == 2 && status->finished.load() && valid;
                if (!pollBeforeStop) valid = oneWarning() && valid;
                valid = recorder.takeWriteFailures().size() == 0 && valid;
                juce::WavAudioFormat format;
                std::unique_ptr<juce::AudioFormatReader> reader(format.createReaderFor(file.createInputStream().release(), true));
                juce::AudioBuffer<float> captured(1, acceptedFrames);
                valid = reader != nullptr && reader->lengthInSamples == acceptedFrames
                    && reader->read(&captured, 0, acceptedFrames, 0, true, false) && valid;
                for (int sample = 0; sample < acceptedFrames && valid; ++sample)
                    valid = captured.getSample(0, sample) == 0.125f;
                const auto saved = juce::JSON::parse(status->journalFile.loadFileAsString());
                valid = static_cast<int>(saved["writeFault"]) == RecordingWriteStatus::inputOverflow
                    && static_cast<int>(saved["writtenSamples"]) == acceptedFrames
                    && static_cast<int>(saved["droppedSamples"]) == 32 && valid;
                {
                    auto trailing = file.createOutputStream();
                    trailing->setPosition(file.getSize()); trailing->writeInt(0); trailing->flush();
                }
                valid = static_cast<int>(RecordingRecovery::inspect(saved)["recoverableFrames"]) == acceptedFrames && valid;
                // Previously saved overflow journals had writeFault=0. Their
                // recorded dropped count must survive a clean-exit marker too.
                if (!pollBeforeStop) {
                    auto legacy = saved.clone();
                    legacy.getDynamicObject()->setProperty("writeFault", 0);
                    valid = RecoveryJournal::write(status->journalFile, legacy) && valid;
                }
            }
        }
        // A clean application exit must not hide a take with lost input.
        valid = RecoveryJournal::discover(journals).size() == 1 && valid;
        check(pollBeforeStop ? "recording_overflow_live_warning_drains_prefix_once"
                            : "recording_overflow_stop_warning_drains_prefix_once", valid);
    }
    // No device or user preferences: native recorder, synthetic audio and an
    // isolated journal. The bounded total fits each writer FIFO even if disk
    // scheduling pauses, so a preview-induced lost frame cannot be hidden.
    const auto previewRoot = directory.getChildFile("recording-preview");
    previewRoot.createDirectory();
    for (const int blockSize : { 8, 16, 64 })
    {
        const auto blockRoot = previewRoot.getChildFile("blocks-" + juce::String(blockSize));
        const auto checkBlock = [&](const char* name, bool passed) {
            const auto qualifiedName = juce::String(name) + "_" + juce::String(blockSize) + "_samples";
            check(qualifiedName.toRawUTF8(), passed);
        };
        AudioRecorder recorder(blockRoot.getChildFile("journals"));
        const auto monoFile = blockRoot.getChildFile("mono.wav");
        const auto stereoFile = blockRoot.getChildFile("stereo.wav");
        const bool started = recorder.startRecording("mono", monoFile, 48000.0, 1)
            && recorder.startRecording("stereo", stereoFile, 48000.0, 2);
        checkBlock("recording_preview_concurrent_fixture_started", started);
        if (started)
        {
            juce::AudioBuffer<float> mono(1, blockSize), stereo(2, blockSize);
            for (int sample = 0; sample < blockSize; ++sample)
            {
                mono.setSample(0, sample, 0.125f);
                stereo.setSample(0, sample, 0.125f); stereo.setSample(1, sample, -0.25f);
            }
            const auto write = [&] {
                recorder.writeBlock("mono", mono, blockSize);
                recorder.writeBlock("stereo", stereo, blockSize);
            };
            for (int block = 0; block < 4; ++block) write();
            juce::WaitableEvent written;
            bool independent = false;
            std::thread writer;
            {
                // Deliberately stall every non-realtime preview/status lock.
                // Audio writes must finish before these locks are released.
                const juce::ScopedLock previewLock(recorder.previewRegistryLock);
                const juce::ScopedLock statusLock(recorder.statusLock);
                const juce::ScopedLock growthLock(recorder.recordingPreviews.at("mono")->growthLock);
                writer = std::thread([&] { for (int block = 0; block < 64; ++block) write(); written.signal(); });
                independent = written.wait(2000);
            }
            writer.join();
            checkBlock("recording_writes_ignore_preview_status_growth_locks", independent);
            std::atomic<bool> done { false }, previewValid { true };
            std::atomic<int> polls { 0 };
            juce::WaitableEvent polling;
            std::thread reader([&] {
                polling.signal();
                while (!done.load(std::memory_order_acquire))
                {
                    for (const auto& id : { "mono", "stereo" })
                    {
                        const auto peaks = recorder.getRecordingPeaks(id, 256, 2048);
                        if (const auto* values = peaks.getArray(); values != nullptr && !values->isEmpty())
                        {
                            const int channels = static_cast<int>((*values)[0]);
                            if (channels != (juce::String(id) == "mono" ? 1 : 2)
                                || (values->size() - 1) % (channels * 2) != 0) previewValid = false;
                        }
                    }
                    if (recorder.takeWriteFailures().size() != 0) previewValid = false;
                    recorder.maintainRecordingPreviews();
                    polls.fetch_add(1, std::memory_order_release);
                    std::this_thread::yield();
                }
            });
            polling.wait(2000);
            for (int block = 0; block < 512; ++block)
            {
                write();
                if (block % 16 == 0) juce::Thread::sleep(1);
            }
            done.store(true, std::memory_order_release); reader.join();
            const auto completed = recorder.stopAllRecordings(48000.0);
            const int expectedFrames = (4 + 64 + 512) * blockSize;
            bool exact = completed.size() == 2 && previewValid && polls.load() > 0
                && recorder.getWriteLockMissCount() == 0 && recorder.getWriterBufferOverflowCount() == 0;
            for (const auto& file : { monoFile, stereoFile })
            {
                juce::WavAudioFormat format;
                std::unique_ptr<juce::AudioFormatReader> audio(format.createReaderFor(new juce::FileInputStream(file), true));
                const int channels = file == monoFile ? 1 : 2;
                juce::AudioBuffer<float> samples(channels, expectedFrames);
                const bool readable = audio && audio->lengthInSamples == expectedFrames
                    && audio->read(&samples, 0, expectedFrames, 0, true, true);
                exact = readable && exact;
                if (readable) for (int channel = 0; channel < channels; ++channel)
                    for (int sample = 0; sample < expectedFrames; ++sample)
                        exact = exact && samples.getSample(channel, sample) == (channel == 0 ? 0.125f : -0.25f);
            }
            checkBlock("recording_preview_status_poll_preserves_every_pcm_frame", exact);
        }
    }
    {
        AudioRecorder recorder(previewRoot.getChildFile("boundary-journals"));
        const auto firstFile = previewRoot.getChildFile("boundary.wav");
        const bool started = recorder.startRecording("boundary", firstFile, 48000.0, 1);
        check("recording_preview_boundary_fixture_started", started);
        if (started)
        {
            juce::AudioBuffer<float> block(1, 256);
            block.clear(); block.setSample(0, 0, 0.125f);
            recorder.writeBlock("boundary", block, 256);
            const auto first = recorder.getRecordingPeaks("boundary", 256, 1);
            block.clear(); block.setSample(0, 0, 0.75f);
            recorder.writeBlock("boundary", block, 255);
            const auto partial = recorder.getRecordingPeaks("boundary", 256, 2);
            block.clear(); recorder.writeBlock("boundary", block, 1);
            const auto repeated = recorder.getRecordingPeaks("boundary", 256, 1);
            const auto appended = recorder.getRecordingPeaks("boundary", 256, 1, 256);
            check("recording_preview_complete_bucket_append_matches_refetch",
                first.size() == 3 && partial.size() == 3 && repeated.size() == 3 && appended.size() == 3
                && static_cast<float>(first[2]) == 0.125f && static_cast<float>(repeated[2]) == 0.125f
                && static_cast<float>(appended[2]) == 0.75f);
            auto retained = recorder.recordingPreviews.at("boundary");
            std::atomic<bool> done { false }, valid { true };
            std::thread reader([&] {
                while (!done.load(std::memory_order_acquire))
                {
                    const auto peaks = recorder.getRecordingPeaks("boundary", 256, 8192);
                    if (const auto* values = peaks.getArray(); values != nullptr && !values->isEmpty())
                        if (static_cast<int>((*values)[0]) != 1 || values->size() > 5) valid = false;
                }
            });
            AudioRecorder::CompletedRecording previous;
            const bool rolled = recorder.rolloverRecording("boundary", previewRoot.getChildFile("rolled.wav"), 48000.0, 1, 4.0, previous);
            block.clear(); block.setSample(0, 0, -0.5f); recorder.writeBlock("boundary", block, 256);
            const auto rolledPeaks = recorder.getRecordingPeaks("boundary", 256, 1);
            recorder.stopRecording("boundary");
            done.store(true, std::memory_order_release); reader.join();
            check("recording_preview_stop_rollover_retains_readers_and_resets_take",
                rolled && valid && previous.duration == 512.0 / 48000.0
                && !retained->active.load() && retained->peakChunks[0][1] == 0.125f
                && rolledPeaks.size() == 3 && static_cast<float>(rolledPeaks[1]) == -0.5f
                && recorder.getRecordingPeaks("boundary", 256, 1).size() == 0);
        }
    }
    {
        AudioRecorder recorder(previewRoot.getChildFile("gap-journals"));
        const bool started = recorder.startRecording("gap", previewRoot.getChildFile("gap.wav"), 48000.0, 1);
        check("recording_preview_gap_fixture_started", started);
        if (started)
        {
            // Advance only the preview clock to the first storage boundary.
            // Real writes still exercise the callback's missing-storage path.
            const auto preview = recorder.recordingPreviews.at("gap");
            const auto boundary = preview->peakChunkEntries;
            preview->peakTableSize.store(boundary, std::memory_order_release);
            juce::AudioBuffer<float> block(1, 256);
            block.clear(); block.setSample(0, 0, 0.5f);
            recorder.writeBlock("gap", block, 256);
            const bool clockAdvanced = preview->peakTableSize.load() == boundary + 1;
            recorder.maintainRecordingPreviews();
            block.clear(); block.setSample(0, 0, 0.75f);
            recorder.writeBlock("gap", block, 256);
            const auto peaks = recorder.getRecordingPeaks("gap", 256, 2,
                static_cast<juce::int64>(boundary) * AudioRecorder::recordingPeakStride);
            check("recording_preview_delayed_growth_keeps_zero_gap_and_sample_time",
                clockAdvanced && peaks.size() == 5
                && static_cast<float>(peaks[1]) == 0.0f && static_cast<float>(peaks[2]) == 0.0f
                && static_cast<float>(peaks[4]) == 0.75f);
            const auto maximum = boundary * AudioRecorder::RecordingPreview::PEAK_MAX_CHUNKS;
            preview->peakTableSize.store(maximum, std::memory_order_release);
            recorder.writeBlock("gap", block, 256);
            const auto completed = recorder.stopAllRecordings(48000.0);
            check("recording_preview_capacity_saturates_without_stopping_pcm",
                preview->peakTableSize.load() == maximum && completed.size() == 1
                && completed.front().duration == 768.0 / 48000.0
                && recorder.getWriterBufferOverflowCount() == 0);
        }
    }
    {
        // Virtual published bucket history avoids writing hundreds of seconds
        // of PCM merely to exercise visibility-independent maintenance/bounds.
        AudioRecorder recorder(previewRoot.getChildFile("bounds-journals"));
        auto preview = std::make_shared<AudioRecorder::RecordingPreview>(384000.0, 2);
        recorder.recordingPreviews["virtual"] = preview;
        preview->peakTableSize.store(preview->peakChunkEntries);
        recorder.maintainRecordingPreviews(); // No waveform request preceded this.
        const bool grew = preview->peakAllocatedChunks.load() == 2;
        for (size_t chunk = 0; chunk < 2; ++chunk)
            if (preview->peakChunks[chunk])
                for (size_t entry = 0; entry < preview->peakChunkEntries; ++entry)
                {
                    auto* values = preview->peakChunks[chunk].get() + entry * 4;
                    values[0] = -0.125f; values[1] = 0.25f; values[2] = -0.5f; values[3] = 0.75f;
                }
        preview->peakTableSize.store(preview->peakChunkEntries * 2, std::memory_order_release);
        const auto pixels = recorder.getRecordingPeaks("virtual", 256, std::numeric_limits<int>::max());
        const auto work = recorder.getRecordingPeaks("virtual", 65536, std::numeric_limits<int>::max());
        const auto legacy = recorder.getRecordingPeaks("virtual", 64, 1);
        const auto invalid = recorder.getRecordingPeaks("virtual", 0, 100);
        const auto distant = recorder.getRecordingPeaks("virtual", 256, 10, std::numeric_limits<juce::int64>::max());
        check("recording_preview_maintenance_grows_without_visible_requests", grew);
        check("recording_preview_payload_work_and_integer_bounds",
            pixels.size() == 1 + AudioRecorder::maximumRecordingPeakPixels * 4
            && work.size() == 1 + static_cast<int>(AudioRecorder::maximumRecordingPeakEntriesPerRequest / 256) * 4
            && legacy.size() == 5 && static_cast<float>(legacy[2]) == 0.25f
            && invalid.size() == 0 && distant.size() == 0);
    }

    check("recording_repair_preserves_every_pcm16_value_and_stereo_order", checkRecoveredPCM16Range(directory));
    checkFinalizationRecovery(directory, check);
    const auto root = directory.getChildFile("recording-interruption");
    root.createDirectory();
    const auto journals = root.getChildFile("journals");
    OwnedChildProcess child;
    const auto executable = OpenStudioRuntime::executableFile();
    bool started = child.start({ executable.getFullPathName(), "--recording-recovery-fixture", root.getFullPathName() });
    const auto began = juce::Time::getMillisecondCounterHiRes();
    while (started && child.isRunning() && !root.getChildFile("ready").existsAsFile()
        && juce::Time::getMillisecondCounterHiRes() - began < 5000) juce::Thread::sleep(10);
    started = started && root.getChildFile("ready").existsAsFile() && child.isRunning();
    check("interrupted_recording_child_accepts_audio_without_a_device", started);
    check("recording_discovery_excludes_live_process", RecoveryJournal::discover(journals).size() == 0);
    child.kill();
    const std::atomic<bool> keepRunning { true };
    check("interrupted_recording_child_terminated_before_discovery", child.waitForProcessToFinish(2000, keepRunning));
    const auto found = RecoveryJournal::discover(journals);
    const auto* entries = found.getArray();
    check("interrupted_recording_discovered_after_real_process_death", entries != nullptr && entries->size() == 1);
    if (entries == nullptr || entries->size() != 1) return;
    const auto entry = entries->getFirst();
    const auto id = entry.getProperty("id", "").toString();
    const auto info = RecordingRecovery::inspect(entry);
    check("stale_recording_header_retains_complete_pcm_frames", info.getProperty("error", "").toString().isEmpty()
        && static_cast<juce::int64>(info.getProperty("recoverableFrames", 0)) > 0
        && static_cast<bool>(info.getProperty("staleHeader", false))
        && static_cast<double>(info.getProperty("startTime", 0)) == 2.5);
    const juce::File original(entry.getProperty("path", "").toString());
    juce::MemoryBlock before, after;
    original.loadFileAsData(before);
    const auto repaired = RecordingRecovery::repair(id, [] { return true; }, journals);
    root.getChildFile("repair-result.json").replaceWithText(juce::JSON::toString(repaired));
    const auto repairedPath = repaired.getProperty("repairedPath", "").toString();
    bool readable = repaired.getProperty("error", "").toString().isEmpty() && repairedPath.isNotEmpty();
    if (readable)
    {
        juce::WavAudioFormat format;
        std::unique_ptr<juce::AudioFormatReader> reader(format.createReaderFor(new juce::FileInputStream(juce::File(repairedPath)), true));
        readable = reader && reader->lengthInSamples == static_cast<juce::int64>(info.getProperty("recoverableFrames", 0));
        if (readable)
        {
            juce::AudioBuffer<float> samples(1, 128);
            readable = reader->read(&samples, 0, 128, 0, true, false);
            for (int sample = 0; sample < 128; ++sample) readable = samples.getSample(0, sample) == 0.125f && readable;
        }
    }
    original.loadFileAsData(after);
    check("recording_repair_is_readable_bit_exact_and_preserves_original", readable && before == after);
    const auto cancelled = RecordingRecovery::repair(id, [] { return false; }, journals);
    check("cancelled_recording_repair_preserves_original_and_prior_copy", cancelled.getProperty("error", "").toString().isNotEmpty()
        && juce::File(repairedPath).existsAsFile() && original.getSize() == static_cast<juce::int64>(before.getSize()));
    {
        auto tail = original.createOutputStream();
        tail->setPosition(original.getSize());
        tail->writeByte(0x55); tail->flush();
    }
    const auto truncated = RecordingRecovery::inspect(entry);
    check("recording_partial_pcm_frame_is_omitted_not_invented", static_cast<int>(truncated.getProperty("ignoredTailBytes", 0)) == 1
        && truncated.getProperty("recoverableFrames", 0) == info.getProperty("recoverableFrames", 0));
    auto invalid = entry.clone();
    invalid.getDynamicObject()->setProperty("sampleRate", 44100);
    check("recording_repair_rejects_journal_format_mismatch", RecordingRecovery::inspect(invalid).getProperty("error", "").toString().isNotEmpty());
    check("recovery_ids_cannot_escape_owned_storage", !RecoveryJournal::readInactive("../../outside", journals).isObject()
        && !RecoveryJournal::dismiss("../outside", journals));
    check("recording_dismissal_preserves_both_original_and_repaired_audio", RecoveryJournal::dismiss(id, journals)
        && RecoveryJournal::discover(journals).size() == 0 && original.existsAsFile() && juce::File(repairedPath).existsAsFile());
    {
        AudioRecorder clean(journals);
        const auto file = root.getChildFile("clean.wav");
        check("clean_recording_fixture_starts", clean.startRecording("clean", file, 48000, 2));
        check("recorder_refuses_to_overwrite_an_existing_take", !clean.startRecording("other", file, 48000, 2));
    }
    check("healthy_normal_recording_shutdown_does_not_offer_recovery", RecoveryJournal::discover(journals).size() == 0);
    {
        const auto invalidRoot = root.getChildFile("not-a-directory");
        invalidRoot.replaceWithText("protected");
        AudioRecorder failedJournal(invalidRoot);
        check("recording_is_not_started_without_a_durable_journal", !failedJournal.startRecording("failed", root.getChildFile("failed.wav"), 48000, 1)
            && invalidRoot.loadFileAsString() == "protected");
    }
    juce::String aiId;
    {
        RecoveryJournal ai(journals);
        auto payload = std::make_unique<juce::DynamicObject>();
        payload->setProperty("status", "queued"); payload->setProperty("seed", 123);
        aiId = ai.create("ai", juce::var(payload.release()));
        auto completed = std::make_unique<juce::DynamicObject>();
        completed->setProperty("status", "completed"); completed->setProperty("outputFile", repairedPath);
        check("ai_native_completion_is_journalled_before_frontend_poll", RecoveryJournal::updateOwnedAI(aiId, juce::var(completed.release()), journals));
        ai.markClean();
    }
    const auto recoveredAI = RecoveryJournal::readInactive(aiId, journals);
    check("ai_completed_artifact_survives_clean_restart_and_preserves_request", recoveredAI.getProperty("outputFile", "").toString() == repairedPath
        && static_cast<int>(recoveredAI.getProperty("seed", 0)) == 123 && recoveredAI.getProperty("status", "").toString() == "completed");
    const auto project = root.getChildFile("recovered.osproj");
    const auto savedDocument = juce::String("{\"tracks\":[{\"clips\":[{\"recoveryJobId\":\"") + aiId + "\"}]}]}";
    check("recovery_snapshot_does_not_retire_unsaved_audio", ProjectFileStore::save(project, savedDocument, true, 3, journals).wasOk()
        && RecoveryJournal::readInactive(aiId, journals).isObject());
    check("failed_project_save_keeps_audio_recoverable", ProjectFileStore::save(root, savedDocument, false, 3, journals).failed()
        && RecoveryJournal::readInactive(aiId, journals).isObject());
    check("saving_other_clips_keeps_audio_recoverable", ProjectFileStore::save(project, "{\"tracks\":[]}", false, 3, journals).wasOk()
        && RecoveryJournal::readInactive(aiId, journals).isObject());
    check("explicit_save_retires_only_durable_recovery_audio", ProjectFileStore::save(project, savedDocument, false, 3, journals).wasOk()
        && !RecoveryJournal::readInactive(aiId, journals).isObject() && juce::File(repairedPath).existsAsFile());
    juce::String liveId, unsavedId;
    {
        RecoveryJournal live(journals);
        auto data = juce::JSON::parse("{\"status\":\"completed\"}");
        liveId = live.create("ai", data);
        unsavedId = live.create("ai", data);
        const auto json = juce::String("{\"tracks\":[{\"clips\":[{\"recoveryJobId\":\"") + liveId + "\"}]}]}";
        check("saving_live_ai_result_is_durable", ProjectFileStore::save(project, json, false, 3, journals).wasOk());
        live.update(liveId, data); // A delayed terminal update must not resurrect the reminder.
    }
    check("live_ai_save_acknowledgement_survives_restart", !RecoveryJournal::readInactive(liveId, journals).isObject()
        && RecoveryJournal::readInactive(unsavedId, journals).isObject());
    {
        RecoveryJournal reader(journals);
        juce::String historyId;
        const auto historyEntries = [&reader] (const juce::String& projectId) { return reader.aiHistory(projectId)["entries"]; };
        {
            RecoveryJournal writer(journals);
            auto request = juce::JSON::parse(R"({"projectId":"history-project","status":"completed","modelId":"fixture-model","workflowId":"text-to-music","trackId":"track","params":{"seed":42},"outputFile":"fixture.wav","provenance":{"scriptVersion":"fixture-v1"}})");
            historyId = writer.create("ai", request);
            check("ai_history_excludes_another_live_owner", historyEntries("history-project").size() == 0);
        }
        check("ai_history_recovers_closed_session_with_provenance", historyEntries("history-project").size() == 1
            && historyEntries("history-project")[0]["provenance"]["scriptVersion"].toString() == "fixture-v1");
        check("ai_history_scopes_project_and_rejects_empty_identity", historyEntries("other-project").size() == 0 && historyEntries(juce::String()).size() == 0);
        const auto savedHistory = juce::String(R"({"projectPersistentId":"history-project","tracks":[],"aiGenerationHistory":[{"projectId":"history-project","id":")")
            + historyId + R"(","artifact":{"filePath":"fixture.wav"}}]})";
        check("unpublished_collection_staging_keeps_ai_recovery_reminder", ProjectFileStore::saveJsonDocument(root.getChildFile("history-staging.osproj"), savedHistory).wasOk()
            && RecoveryJournal::readInactive(historyId, journals).isObject());
        check("saving_candidate_without_timeline_clip_retires_reminder", ProjectFileStore::save(project, savedHistory, false, 3, journals).wasOk()
            && !RecoveryJournal::readInactive(historyId, journals).isObject());
        check("ai_history_survives_reminder_acknowledgement", historyEntries("history-project").size() == 1);
        const auto ownId = reader.create("ai", juce::JSON::parse(R"({"projectId":"history-project","status":"cancelled"})"));
        check("ai_history_includes_own_current_and_cancelled_attempts", ownId.isNotEmpty() && historyEntries("history-project").size() == 2);
        check("ai_history_does_not_modify_or_restart_journals", juce::JSON::parse(reader.entryFile(ownId).loadFileAsString())["status"].toString() == "cancelled");
    }
    juce::String stemId;
    {
        RecoveryJournal writer(journals);
        auto request = juce::JSON::parse(R"({"projectId":"stem-project","requestId":"stem-request","status":"running","params":{"record":{"source":{"offset":2.25,"duration":4.5,"identity":"source-window"}}}})");
        stemId = writer.create("stem", request);
        const auto completed = juce::JSON::parse(R"({"status":"completed","stemFiles":[{"name":"Vocals","filePath":"retained-vocals.wav"},{"name":"Drums","filePath":"retained-drums.wav"}]})");
        check("stem_journal_creation_and_owned_terminal_publication", stemId.isNotEmpty() && RecoveryJournal::updateOwnedAI(stemId, completed, journals));
        writer.update(stemId, juce::JSON::parse(R"({"status":"running","stemFiles":[]})"));
        const auto retained = juce::JSON::parse(writer.entryFile(stemId).loadFileAsString());
        check("stem_terminal_files_survive_late_frontend_status", retained["status"].toString() == "completed" && retained["stemFiles"].size() == 2);
        check("stem_journal_excludes_live_owner", !RecoveryJournal::readInactive(stemId, journals).isObject());
        writer.markClean();
    }
    const auto recoveredStem = RecoveryJournal::readInactive(stemId, journals);
    check("stem_results_survive_clean_shutdown_with_source_interval", recoveredStem["stemFiles"].size() == 2
        && recoveredStem["requestId"].toString() == "stem-request" && static_cast<double>(recoveredStem["params"]["record"]["source"]["offset"]) == 2.25);
    check("stem_closed_owner_rejects_terminal_rewrite", !RecoveryJournal::updateOwnedAI(stemId, juce::JSON::parse(R"({"status":"cancelled"})"), journals));
    {
        RecoveryJournal reader(journals);
        check("stem_history_is_scoped_and_separate_from_generation", reader.aiHistory("stem-project", "stem")["entries"].size() == 1
            && reader.aiHistory("other-project", "stem")["entries"].size() == 0 && reader.aiHistory("stem-project")["entries"].size() == 0);
    }
    const auto savedStems = juce::String(R"({"projectPersistentId":"stem-project","tracks":[],"stemSeparations":[{"projectId":"stem-project","id":")")
        + stemId + R"(","status":"ready","files":[{"name":"Vocals","filePath":"retained-vocals.wav"}]}]})";
    check("stem_snapshot_does_not_acknowledge_unsaved_result", ProjectFileStore::save(project, savedStems, true, 3, journals).wasOk()
        && RecoveryJournal::readInactive(stemId, journals).isObject());
    check("stem_explicit_save_acknowledges_retained_results", ProjectFileStore::save(project, savedStems, false, 3, journals).wasOk()
        && !RecoveryJournal::readInactive(stemId, journals).isObject());
}
