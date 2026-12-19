#pragma once
#include "ProjectTabSession.h"

template <typename Check>
void runProjectTabSessionRegression(const juce::File& directory, Check check)
{
    const auto file = directory.getChildFile("project-tabs-fixture.json");
    const auto first = juce::String(R"({"version":1,"activeTabId":"a","documents":[{"id":"a","name":"First","projectPath":null,"isModified":true,"data":{"tracks":[]},"view":{}}]})");
    check("project_tabs_atomic_session_roundtrip", ProjectTabSession::write(file, first).wasOk() && ProjectTabSession::read(file) == first, "A checked session stores unsaved project data separately from project files.");
    const auto firstUse = directory.getNonexistentChildFile("project-tabs-first-use", "").getChildFile("ProjectTabs");
    const auto firstUseSession = firstUse.getChildFile("session.json");
    check("project_tabs_first_use_creates_session_folder",
          !firstUse.exists() && ProjectTabSession::write(firstUseSession, first).wasOk()
              && ProjectTabSession::read(firstUseSession) == first,
          "The first tab checkpoint creates its absent storage directory and round-trips the session.");
    auto bad = juce::JSON::parse(first); bad.getDynamicObject()->setProperty("activeTabId", "missing");
    check("project_tabs_invalid_write_retains_previous", ProjectTabSession::write(file, juce::JSON::toString(bad)).failed() && ProjectTabSession::read(file) == first, "Invalid active ownership cannot overwrite a prior session.");
    auto duplicate = juce::JSON::parse(first); auto* documents = duplicate["documents"].getArray(); documents->add(documents->getReference(0).clone());
    check("project_tabs_duplicate_owners_rejected", !ProjectTabSession::valid(juce::JSON::toString(duplicate)), "Duplicate document identities are rejected.");
    auto overflow = juce::JSON::parse(first); auto* entries = overflow["documents"].getArray();
    for (int i = 1; i < 9; ++i) { auto entry = entries->getReference(0).clone(); entry.getDynamicObject()->setProperty("id", "tab" + juce::String(i)); entries->add(entry); }
    check("project_tabs_nine_documents_rejected", !ProjectTabSession::valid(juce::JSON::toString(overflow)), "The session owns at most eight documents; this is not a heap limit.");
    const auto corrupt = directory.getChildFile("project-tabs-corrupt.json"); corrupt.replaceWithText("{broken");
    check("project_tabs_corrupt_read_is_empty", ProjectTabSession::read(corrupt).isEmpty(), "Corrupt session input is not presented as a usable project.");
    const auto absent = directory.getChildFile("project-tabs-absent.json");
    check("project_tabs_absent_read_is_empty", ProjectTabSession::read(absent).isEmpty(), "Missing prior sessions do not fabricate tab contents.");
}
