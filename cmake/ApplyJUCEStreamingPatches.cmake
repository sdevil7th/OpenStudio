# Pinned JUCE 9.0.1 only. Background retry/EOF scheduling; no new callback lock,
# source read or wakeup operation. Verify every replacement, including reruns.
set(OS_STREAMING_SOURCE "${JUCE_SOURCE_DIR}/modules/juce_audio_formats/format/juce_BufferingAudioFormatReader.cpp")
set(OS_STREAMING_HEADER "${JUCE_SOURCE_DIR}/modules/juce_audio_formats/format/juce_BufferingAudioFormatReader.h")
if(NOT EXISTS "${OS_STREAMING_SOURCE}" OR NOT EXISTS "${OS_STREAMING_HEADER}")
    message(FATAL_ERROR "Pinned JUCE streaming reader source is missing")
endif()
file(READ "${OS_STREAMING_SOURCE}" OS_STREAMING_TEXT)
set(OS_STREAMING_ORIGINAL "${OS_STREAMING_TEXT}")
function(os_streaming_replace original replacement)
    string(FIND "${OS_STREAMING_TEXT}" "${replacement}" patched)
    if(patched GREATER_EQUAL 0)
        return()
    endif()
    string(FIND "${OS_STREAMING_TEXT}" "${original}" found)
    if(found LESS 0)
        message(FATAL_ERROR "Pinned JUCE streaming patch context changed; refusing an unverified rewrite")
    endif()
    string(REPLACE "${original}" "${replacement}" updated "${OS_STREAMING_TEXT}")
    set(OS_STREAMING_TEXT "${updated}" PARENT_SCOPE)
endfunction()
os_streaming_replace(
"void BufferingAudioReader::setReadTimeout (int timeoutMilliseconds) noexcept
{
    timeoutMs = timeoutMilliseconds;
}"
"void BufferingAudioReader::setReadTimeout (int timeoutMilliseconds) noexcept
{
    timeoutMs = timeoutMilliseconds;
}

void BufferingAudioReader::requestReadAhead (int64 samplePosition)
{
    // OpenStudio control-thread hint only: this takes the scheduling lock.
    nextReadPosition = samplePosition;
    thread.moveToFrontOfQueue (this);
}")
os_streaming_replace(
"        if (blocks.getUnchecked (i)->range.intersects (Range<int64> (pos, endPos)))"
"        if (blocks.getUnchecked (i)->allSamplesRead
            && blocks.getUnchecked (i)->range.intersects (Range<int64> (pos, endPos)))")
os_streaming_replace(
"    if (newBlocks.size() == numBlocks)"
"    // OpenStudio: a short EOF window can be complete with fewer blocks.
    const auto requiredBlocks = endPos > pos ? 1 + (endPos - pos - 1) / samplesPerBlock : 0;
    if (newBlocks.size() == requiredBlocks)")
os_streaming_replace(
"    for (auto p = pos; p < endPos; p += samplesPerBlock)
    {
        if (getBlockContaining (p) == nullptr)
        {
            newBlocks.add (new BufferedBlock (*source, p, samplesPerBlock));"
"    bool readSucceeded = true;
    for (auto p = pos; p < endPos; p += samplesPerBlock)
    {
        const auto* existing = getBlockContaining (p);
        if (existing == nullptr || ! existing->allSamplesRead)
        {
            // OpenStudio: failed I/O must not remain permanently cached.
            auto* replacement = new BufferedBlock (*source, p, samplesPerBlock);
            readSucceeded = replacement->allSamplesRead;
            newBlocks.add (replacement);")
os_streaming_replace(
"        newBlocks.removeObject (blocks.getUnchecked (i), false);

    return true;"
"        newBlocks.removeObject (blocks.getUnchecked (i), false);

    // Failed storage retries use the existing 100 ms idle cadence, not a hot loop.
    return readSucceeded;")
os_streaming_replace(
"int BufferingAudioReader::useTimeSlice()
{
    return readNextBufferChunk() ? 1 : 100;
}"
"int BufferingAudioReader::useTimeSlice()
{
    if (readNextBufferChunk()) return 1;
    const auto position = nextReadPosition.load();
    const auto* current = getBlockContaining (position);
    // Observe atomic playing-seek hints promptly without a callback-side wake.
    // Actual failed storage retains the bounded 100 ms retry cadence.
    return position >= lengthInSamples || (current != nullptr && current->allSamplesRead) ? 5 : 100;
}")
set(OS_STREAMING_PATCHED_CPP "${OS_STREAMING_TEXT}")
file(READ "${OS_STREAMING_HEADER}" OS_STREAMING_TEXT)
set(OS_STREAMING_ORIGINAL_HEADER "${OS_STREAMING_TEXT}")
os_streaming_replace(
"    void setReadTimeout (int timeoutMilliseconds) noexcept;"
"    void setReadTimeout (int timeoutMilliseconds) noexcept;

    /** OpenStudio control-thread only: publish a seek and wake the read-ahead
        scheduler. Takes a scheduling lock; never call from an audio callback. */
    void requestReadAhead (int64 samplePosition);")
# Validate both files completely before writing either.
if(NOT OS_STREAMING_PATCHED_CPP STREQUAL OS_STREAMING_ORIGINAL)
    file(WRITE "${OS_STREAMING_SOURCE}" "${OS_STREAMING_PATCHED_CPP}")
endif()
if(NOT OS_STREAMING_TEXT STREQUAL OS_STREAMING_ORIGINAL_HEADER)
    file(WRITE "${OS_STREAMING_HEADER}" "${OS_STREAMING_TEXT}")
endif()
