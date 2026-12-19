#include "MIDIRecorder.h"

struct MIDIRecorder::PendingRecordings
{
    std::map<juce::String, ActiveMIDIRecording> takes;
};


MIDIRecorder::ActiveMIDIRecording::ActiveMIDIRecording()
{
    incoming.reserve(1024);
    batch.reserve(1024);
}

void MIDIRecorder::startRecording(const juce::String& trackId, double sampleRate)
{
    // Prepare allocations and retire a previous take off the driver lock.
    std::map<juce::String, ActiveMIDIRecording> prepared;
    auto& state = prepared[trackId];
    state.trackId = trackId;
    state.sampleRate = sampleRate;
    state.generation = nextPreviewGeneration.fetch_add(1, std::memory_order_relaxed);
    {
        const juce::ScopedLock sl(recLock);
        auto previous = activeRecordings.extract(trackId);
        activeRecordings.insert(prepared.extract(trackId));
        if (previous) prepared.insert(std::move(previous));
    }
    juce::Logger::writeToLog("MIDIRecorder: Started recording track " + trackId);
}

void MIDIRecorder::recordEvent(const juce::String& trackId, double timeInSeconds, const juce::MidiMessage& message)
{
    // Only MIDI driver threads and the virtual keyboard produce events.
    // Serialise those producers, never skip a hit when another port is active.
    const juce::ScopedLock sl(recLock);
    auto it = activeRecordings.find(trackId);
    if (it == activeRecordings.end()) return;
    auto& state = it->second;
    state.incoming.emplace_back(juce::jmax(0.0, timeInSeconds - state.startTime), message);
}

void MIDIRecorder::ActiveMIDIRecording::appendBatch(bool updatePreview)
{
    for (auto& event : batch)
    {
        if (updatePreview)
        {
            if (event.message.isNoteOnOrOff()) previewNoteIndices.push_back(events.size());
            updateHeldNotes(event);
        }
        events.push_back(std::move(event));
    }
    batch.clear();
}

void MIDIRecorder::ActiveMIDIRecording::updateHeldNotes(const MIDIEvent& event)
{
    const auto& message = event.message;
    if (message.isNoteOn())
    {
        activeHeldNotes.push_back({ message.getNoteNumber(), message.getChannel(), event.timestamp });
    }
    else if (message.isNoteOff())
    {
        const auto found = std::find_if(activeHeldNotes.rbegin(), activeHeldNotes.rend(),
            [&](const auto& held) { return held.note == message.getNoteNumber() && held.channel == message.getChannel(); });
        if (found != activeHeldNotes.rend()) activeHeldNotes.erase(std::next(found).base());
    }
    else if (message.isAllNotesOff() || message.isAllSoundOff())
    {
        activeHeldNotes.erase(std::remove_if(activeHeldNotes.begin(), activeHeldNotes.end(),
            [&](const auto& held) { return held.channel == message.getChannel(); }), activeHeldNotes.end());
    }
}

void MIDIRecorder::setRecordingStartTime(const juce::String& trackId, double timeInSeconds)
{
    const juce::ScopedLock stl(recLock);
    auto it = activeRecordings.find(trackId);
    if (it != activeRecordings.end())
    {
        it->second.startTime = timeInSeconds;
    }
}

bool MIDIRecorder::isRecording(const juce::String& trackId) const
{
    const juce::ScopedTryLock stl(recLock);
    if (!stl.isLocked())
        return false;

    auto it = activeRecordings.find(trackId);
    return it != activeRecordings.end();
}

MIDIRecorder::Pending MIDIRecorder::detachRecordings()
{
    auto detached = std::make_shared<PendingRecordings>();
    const juce::ScopedLock sl(recLock);
    detached->takes.swap(activeRecordings);
    return detached->takes.empty() ? Pending() : detached;
}

std::vector<MIDIRecorder::CompletedMIDIRecording> MIDIRecorder::stopAllRecordings(const juce::File& outputFolder, double tempo)
{
    return finalizeRecordings(detachRecordings(), outputFolder, tempo);
}

MIDIRecorder::Pending MIDIRecorder::detachForRollover(
    const std::vector<juce::String>& trackIds, double sampleRate, double newStartTime)
{
    std::map<juce::String, ActiveMIDIRecording> replacementRecordings;
    for (const auto& trackId : trackIds)
    {
        auto& state = replacementRecordings[trackId];
        state.trackId = trackId;
        state.startTime = newStartTime;
        state.sampleRate = sampleRate;
        state.generation = nextPreviewGeneration.fetch_add(1, std::memory_order_relaxed);
    }
    auto detached = std::make_shared<PendingRecordings>();
    {
        const juce::ScopedLock sl(recLock);
        detached->takes.swap(activeRecordings);
        activeRecordings.swap(replacementRecordings);
    }
    return detached;
}

std::vector<MIDIRecorder::CompletedMIDIRecording> MIDIRecorder::rolloverRecordings(
    const std::vector<juce::String>& trackIds, double sampleRate, double newStartTime,
    const juce::File& outputFolder, double tempo)
{
    return finalizeRecordings(detachForRollover(trackIds, sampleRate, newStartTime), outputFolder, tempo);
}

std::vector<MIDIRecorder::CompletedMIDIRecording> MIDIRecorder::finalizeRecordings(
    Pending recordings, const juce::File& outputFolder, double tempo)
{
    if (!recordings) return {};
    return finalizeDetachedRecordings(recordings->takes, outputFolder, tempo);
}

std::vector<MIDIRecorder::CompletedMIDIRecording> MIDIRecorder::finalizeDetachedRecordings(
    std::map<juce::String, ActiveMIDIRecording>& recordings,
    const juce::File& outputFolder,
    double tempo)
{
    std::vector<CompletedMIDIRecording> completed;
    for (auto& [trackId, state] : recordings)
    {
        // A take may finish before its first preview, or between polls.
        state.batch.swap(state.incoming);
        state.appendBatch(false);
        if (state.events.empty())
            continue;

        // Sort events by timestamp
        std::stable_sort(state.events.begin(), state.events.end(),
            [](const MIDIEvent& a, const MIDIEvent& b) { return a.timestamp < b.timestamp; });

        // Calculate duration from last event
        double duration = 0.0;
        for (const auto& evt : state.events)
        {
            if (evt.timestamp > duration)
                duration = evt.timestamp;
        }
        duration += 0.5;  // Add 500ms buffer after last event

        CompletedMIDIRecording clip;
        clip.trackId = trackId;
        clip.startTime = state.startTime;
        clip.duration = duration;
        clip.events = std::move(state.events);

        // Export to .mid file for persistence
        if (outputFolder.exists() || outputFolder.createDirectory())
        {
            auto filename = "Track_" + trackId + "_MIDI_" + juce::Uuid().toString() + ".mid";
            auto midiFile = outputFolder.getChildFile(filename);

            MIDIClip tempClip("Recording", 0.0, duration);
            for (const auto& evt : clip.events)
            {
                tempClip.addEvent(evt);
            }

            if (tempClip.exportToMidiFile(midiFile, tempo))
            {
                clip.midiFile = midiFile;
                juce::Logger::writeToLog("MIDIRecorder: Exported " + juce::String(clip.events.size()) +
                                         " events to " + midiFile.getFullPathName());
            }
        }

        completed.push_back(std::move(clip));
    }

    juce::Logger::writeToLog("MIDIRecorder: Stopped all recordings. Completed " +
                             juce::String(completed.size()) + " MIDI clips.");

    return completed;
}

juce::Array<juce::var> MIDIRecorder::serializeClipEvents(const std::vector<MIDIEvent>& events)
{
    juce::Array<juce::var> result;
    result.ensureStorageAllocated(static_cast<int>(events.size()));
    for (const auto& event : events)
    {
        const auto& message = event.message;
        if (message.getChannel() <= 0) continue; // SysEx is retained only in the raw .mid file.
        juce::var item(new juce::DynamicObject());
        auto& obj = *item.getDynamicObject();
        obj.setProperty("timestamp", event.timestamp);
        obj.setProperty("channel", message.getChannel());
        if (message.isNoteOnOrOff())
        {
            obj.setProperty("type", message.isNoteOn() ? "noteOn" : "noteOff");
            obj.setProperty("note", message.getNoteNumber());
            obj.setProperty("velocity", message.getVelocity());
            if (message.isNoteOff()) obj.setProperty("releaseVelocity", message.getVelocity());
        }
        else if (message.isController())
        {
            obj.setProperty("type", "cc");
            obj.setProperty("controller", message.getControllerNumber());
            obj.setProperty("value", message.getControllerValue());
        }
        else if (message.isPitchWheel())
        {
            obj.setProperty("type", "pitchBend");
            obj.setProperty("value", message.getPitchWheelValue());
        }
        else if (message.isAftertouch())
        {
            obj.setProperty("type", "polyPressure");
            obj.setProperty("note", message.getNoteNumber());
            obj.setProperty("value", message.getAfterTouchValue());
        }
        else if (message.isChannelPressure())
        {
            obj.setProperty("type", "channelPressure");
            obj.setProperty("value", message.getChannelPressureValue());
        }
        else if (message.isProgramChange())
        {
            obj.setProperty("type", "programChange");
            obj.setProperty("value", message.getProgramChangeNumber());
        }
        else continue;
        result.add(std::move(item));
    }
    return result;
}

std::vector<MIDIRecorder::LivePreviewSnapshot> MIDIRecorder::getLivePreviewSnapshots(
    const std::vector<LivePreviewRequest>& requests)
{
    std::vector<LivePreviewSnapshot> snapshots;

    snapshots.reserve(requests.size());

    for (const auto& request : requests)
    {
        // Start, Stop, rollover and preview are serial message-thread operations.
        // Drivers only access incoming and startTime while holding recLock.
        auto it = activeRecordings.find(request.trackId);
        if (it == activeRecordings.end()) continue;
        auto& state = it->second;
        {
            const juce::ScopedLock sl(recLock);
            state.batch.swap(state.incoming);
        }
#if JUCE_DEBUG
        if (previewBatchProbe) previewBatchProbe();
#endif
        state.appendBatch(true);
        LivePreviewSnapshot snapshot;
        snapshot.trackId = request.trackId;
        snapshot.generation = state.generation;
        snapshot.recordingStartTime = state.startTime;
        snapshot.totalEventCount = static_cast<int>(state.previewNoteIndices.size());

        int copyStartIndex = 0;
        if (request.generation == state.generation)
            copyStartIndex = juce::jlimit(0, snapshot.totalEventCount, request.knownEventCount);

        snapshot.deltaEvents.reserve(static_cast<size_t>(juce::jmax(0, snapshot.totalEventCount - copyStartIndex)));
        for (int eventIndex = copyStartIndex; eventIndex < snapshot.totalEventCount; ++eventIndex)
            snapshot.deltaEvents.push_back(state.events[state.previewNoteIndices[static_cast<size_t>(eventIndex)]]);

        snapshot.activeNotes.reserve(state.activeHeldNotes.size());
        for (const auto& heldNote : state.activeHeldNotes)
        {
            snapshot.activeNotes.push_back(LivePreviewActiveNote {
                heldNote.note,
                heldNote.startTimestamp,
            });
        }

        snapshots.push_back(std::move(snapshot));
    }

    return snapshots;
}

void MIDIRecorder::stopRecording(const juce::String& trackId)
{
    decltype(activeRecordings)::node_type retired;
    {
        const juce::ScopedLock sl(recLock);
        retired = activeRecordings.extract(trackId);
    }
    if (retired)
        juce::Logger::writeToLog("MIDIRecorder: Stopped recording track " + trackId);
}
