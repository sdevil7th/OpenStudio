# JUCE 9.0.1 checks the 32-bit placeholder before looking up the RF64
# payload length. Short RF64 stems then appear to contain zero frames.
set(rf64_source "${JUCE_SOURCE_DIR}/modules/juce_audio_formats/codecs/juce_WavAudioFormat.cpp")
file(READ "${rf64_source}" rf64_text)

set(rf64_bounds_old [=[                auto snappedLength = (int64) length + (int64) (length & 1);
                const auto numBytesAvailable = input->getNumBytesRemaining();

                if (numBytesAvailable >= 0 && snappedLength > numBytesAvailable)
                {
                    // Malformed chunk, its length is longer than the stream itself
                    return;
                }

                auto chunkEnd = input->getPosition() + snappedLength;]=])
set(rf64_bounds_new [=[                // RF64 data uses the ds64 byte count, even for files smaller than 4 GiB.
                const auto payload = isRF64 && chunkType == chunkName ("data") ? dataLength : (int64) length;
                const auto start = input->getPosition();
                const auto maxPosition = std::numeric_limits<int64>::max();
                if (payload < 0 || start < 0 || payload > maxPosition - start - (payload & 1))
                    return;

                const auto snappedLength = payload + (payload & 1);
                const auto chunkEnd = start + snappedLength;
                const auto numBytesAvailable = input->getNumBytesRemaining();
                if ((numBytesAvailable >= 0 && snappedLength > numBytesAvailable)
                    || (isRF64 && (end > (uint64) maxPosition || (uint64) chunkEnd > end)))
                    return;]=])

set(rf64_data_old [=[                    if (isRF64)
                    {
                        if (dataLength > 0)
                            chunkEnd = input->getPosition() + dataLength + (dataLength & 1);
                    }
                    else
                    {
                        dataLength = length;
                    }

                    dataChunkStart = input->getPosition();]=])
set(rf64_data_new [=[                    dataLength = payload;
                    dataChunkStart = start;]=])

# Both edits must match exactly once, either both pristine or both applied.
unset(rf64_version)
foreach(block bounds data)
    string(FIND "${rf64_text}" "${rf64_${block}_old}" old_at)
    string(FIND "${rf64_text}" "${rf64_${block}_new}" new_at)
    if(old_at GREATER_EQUAL 0 AND new_at EQUAL -1)
        set(version old)
    elseif(new_at GREATER_EQUAL 0 AND old_at EQUAL -1)
        set(version new)
    else()
        message(FATAL_ERROR "Unexpected pinned JUCE RF64 ${block} block")
    endif()
    string(FIND "${rf64_text}" "${rf64_${block}_${version}}" last REVERSE)
    if(NOT last EQUAL ${version}_at OR (DEFINED rf64_version AND NOT rf64_version STREQUAL version))
        message(FATAL_ERROR "Mixed or ambiguous pinned JUCE RF64 patch")
    endif()
    set(rf64_version "${version}")
    string(REPLACE "${rf64_${block}_old}" "${rf64_${block}_new}" rf64_text "${rf64_text}")
endforeach()
if(rf64_version STREQUAL "old")
    file(WRITE "${rf64_source}" "${rf64_text}")
    message(STATUS "Applied JUCE RF64 data length patch")
endif()
