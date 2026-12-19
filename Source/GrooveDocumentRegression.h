#pragma once
#include "GrooveDocumentIO.h"
#include "ProjectFileStore.h"

template <typename Check>
void runGrooveDocumentRegression(const juce::File& directory, Check check)
{
    const auto file = directory.getChildFile("exchange.osgroove");
    const auto text = juce::String("{\"format\":\"openstudio-groove\",\"version\":1,\"name\":\"")
        + juce::String::charToString(0x09b8) + " groove\",\"gridBeats\":0.5,\"offsets\":[0,0.1],\"velocities\":[80,100]}";
    const bool wrote = ProjectFileStore::saveJsonDocument(file, text).wasOk();
    const auto loaded = GrooveDocumentIO::read(file);
    check("groove_document_utf8", wrote && static_cast<bool>(loaded["success"]) && loaded["json"].toString() == text,
          "Atomic metadata writer and bounded groove reader preserve UTF-8 without project-path rewriting.");
    const auto originalHash = juce::SHA256(file).toHexString();
    check("groove_document_failed_save_preserves", !ProjectFileStore::saveJsonDocument(file, "{broken").wasOk()
        && juce::SHA256(file).toHexString() == originalHash, "An invalid JSON save leaves an existing groove file intact.");
    const auto maximum = directory.getChildFile("groove-maximum.osgroove");
    const auto padded = text + juce::String::repeatedString(" ", 65536 - static_cast<int>(text.getNumBytesAsUTF8()));
    check("groove_document_limit", maximum.replaceWithData(padded.toRawUTF8(), padded.getNumBytesAsUTF8())
        && static_cast<bool>(GrooveDocumentIO::read(maximum)["success"]), "An exact 64 KiB UTF-8 document can be read.");
    maximum.appendData(" ", 1);
    check("groove_document_oversize", !static_cast<bool>(GrooveDocumentIO::read(maximum)["success"]), "Reject a 64 KiB + 1 byte file before unbounded reading.");
    const auto binary = directory.getChildFile("groove-invalid.osgroove");
    const unsigned char invalid[] {0xc3, 0x28}; binary.replaceWithData(invalid, sizeof(invalid));
    const bool invalidRejected = !static_cast<bool>(GrooveDocumentIO::read(binary)["success"]);
    const char nul[] {'{','}',0,'x'}; binary.replaceWithData(nul, sizeof(nul));
    check("groove_document_invalid_utf8_null", invalidRejected && !static_cast<bool>(GrooveDocumentIO::read(binary)["success"]),
          "Invalid UTF-8 and embedded null bytes cannot be truncated into an accepted document.");
    binary.replaceWithData(nullptr, 0);
    check("groove_document_missing_empty", !static_cast<bool>(GrooveDocumentIO::read(binary)["success"])
        && !static_cast<bool>(GrooveDocumentIO::read(directory.getChildFile("absent.osgroove"))["success"]), "Missing and empty groove files are rejected.");
}
