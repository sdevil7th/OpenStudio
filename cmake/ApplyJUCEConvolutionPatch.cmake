# In JUCE's delayed partition engine, spectra 1..N-1 already exist at
# the start of the window. Spread their products over the incoming audio
# instead of doing all of them on the last small host block. Keep the FFT,
# segment zero, overlap, latency and floating-point addition order intact.
set(CONV_PATH "${JUCE_SOURCE_DIR}/modules/juce_dsp/frequency/juce_Convolution.cpp")
file(READ "${CONV_PATH}" CONV_SOURCE)
set(CONV_OLD [=[            // processing itself when needed (with latency)
            if (inputDataPos == blockSize)
            {
                // Copy input data in input segment
                auto* inputSegmentData = buffersInputSegments[currentSegment].getWritePointer (0);
                FloatVectorOperations::copy (inputSegmentData, inputData, static_cast<int> (fftSize));

                fftObject->performRealOnlyForwardTransform (inputSegmentData);
                prepareForConvolution (inputSegmentData);

                // Complex multiplication
                FloatVectorOperations::fill (outputTempData, 0, static_cast<int> (fftSize + 1));

                auto index = currentSegment;

                for (size_t i = 1; i < numSegments; ++i)
                {
                    index += indexStep;

                    if (index >= numInputSegments)
                        index -= numInputSegments;

                    convolutionProcessingAndAccumulate (buffersInputSegments[index].getWritePointer (0),
                                                        buffersImpulseSegments[i].getWritePointer (0),
                                                        outputTempData);
                }]=])
set(CONV_NEW [=[            // OpenStudio: partition older spectra by absolute progress. The
            // same boundary is both this slice's end and the next one's
            // start, including short calls, resets and split host blocks.
            const auto boundary = [this] (size_t position)
            {
                return size_t (1 + (uint64 (numSegments - 1) * position) / blockSize);
            };
            const auto previous = inputDataPos - numSamplesToProcess;
            if (previous == 0)
                FloatVectorOperations::fill (outputTempData, 0, static_cast<int> (fftSize + 1));

            const auto first = boundary (previous);
            const auto last = boundary (inputDataPos);
            auto index = currentSegment + first * indexStep;
            for (auto i = first; i < last; ++i, index += indexStep)
            {
                if (index >= numInputSegments)
                    index -= numInputSegments;

                convolutionProcessingAndAccumulate (buffersInputSegments[index].getWritePointer (0),
                                                    buffersImpulseSegments[i].getWritePointer (0),
                                                    outputTempData);
            }

            if (inputDataPos == blockSize)
            {
                auto* inputSegmentData = buffersInputSegments[currentSegment].getWritePointer (0);
                FloatVectorOperations::copy (inputSegmentData, inputData, static_cast<int> (fftSize));

                fftObject->performRealOnlyForwardTransform (inputSegmentData);
                prepareForConvolution (inputSegmentData);]=])
string(FIND "${CONV_SOURCE}" "${CONV_OLD}" CONV_ORIGINAL)
string(FIND "${CONV_SOURCE}" "${CONV_NEW}" CONV_PATCHED)
if(CONV_ORIGINAL GREATER_EQUAL 0 AND CONV_PATCHED LESS 0)
    string(REPLACE "${CONV_OLD}" "${CONV_NEW}" CONV_SOURCE "${CONV_SOURCE}")
    file(WRITE "${CONV_PATH}" "${CONV_SOURCE}")
    message(STATUS "Applied JUCE delayed convolution partition scheduling")
elseif(CONV_PATCHED LESS 0 OR CONV_ORIGINAL GREATER_EQUAL 0)
    message(FATAL_ERROR "Pinned JUCE convolution context changed or patch is partial")
endif()

# Diagnose head and delayed partition work in the actual engine. Ordinary
# builds preprocess away both the include and the probes. The hook is active
# only inside the NAM cabinet scope, never for other convolution users.
function(openstudio_conv_marker context insertion)
    string(FIND "${CONV_SOURCE}" "${insertion}" present)
    if(present LESS 0)
        string(FIND "${CONV_SOURCE}" "${context}" found)
        if(found LESS 0)
            message(FATAL_ERROR "Pinned JUCE convolution trace context changed")
        endif()
        string(REPLACE "${context}" "${insertion}" updated "${CONV_SOURCE}")
        set(CONV_SOURCE "${updated}" PARENT_SCOPE)
    endif()
endfunction()
set(CONV_BEFORE_MARKERS "${CONV_SOURCE}")
openstudio_conv_marker([=[
namespace juce::dsp
{]=] [=[
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
 #include "RealtimeProcessingTrace.h"
#endif
namespace juce::dsp
{]=])
openstudio_conv_marker("            if (! isUniform)\n                tail[channel]->" [=[           #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            ::markCabinetStage ("cab.setup");
           #endif
            if (! isUniform)
                tail[channel]->]=])
openstudio_conv_marker("            if (isZeroDelay)" [=[           #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            if (! isUniform) ::markCabinetStage ("cab.tail");
           #endif
            if (isZeroDelay)]=])
openstudio_conv_marker("            if (! isUniform)\n                output.getSingleChannelBlock" [=[           #if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
            ::markCabinetStage ("cab.head");
           #endif
            if (! isUniform)
                output.getSingleChannelBlock]=])
if(NOT CONV_BEFORE_MARKERS STREQUAL CONV_SOURCE)
    file(WRITE "${CONV_PATH}" "${CONV_SOURCE}")
endif()
