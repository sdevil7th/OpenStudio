#pragma once
#include <JuceHeader.h>

// Owned recording disk work must finish even during shutdown: cancelling a
// queued finalization would lose its MIDI export and recovery publication.
class RecordingOperationQueue
{
public:
    ~RecordingOperationQueue() { join(); }
    void addJob(std::function<void()> work) { pool.addJob(std::move(work)); }
    void join()
    {
        while (pool.getNumJobs() != 0) juce::Thread::sleep(1);
    }
private:
    juce::ThreadPool pool { 1, juce::Thread::osDefaultStackSize, juce::Thread::Priority::normal };
};
