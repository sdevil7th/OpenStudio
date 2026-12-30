#pragma once
#include "UserLibraryCatalog.h"

template <typename Check>
void runUserLibraryRegression(const juce::File& directory, Check check)
{
    const auto root = directory.getChildFile("library-fixtures");
    const auto nested = root.getChildFile("nested"); nested.createDirectory();
    const auto audio = nested.getChildFile(juce::String::fromUTF8("groove-\xe0\xa6\xac\xe0\xa6\xbe\xe0\xa6\x82\xe0\xa6\xb2\xe0\xa6\xbe.wav"));
    audio.replaceWithText("discovery uses file metadata, not decoders");
    root.getChildFile("ignored.txt").replaceWithText("not audio");
    const auto catalogFile = directory.getChildFile("library-catalog.json"); catalogFile.deleteFile();
    auto input = [](const juce::String& action, const juce::String& path = {}) {
        auto* object = new juce::DynamicObject(); object->setProperty("action", action); if (path.isNotEmpty()) object->setProperty("path", path); return juce::var(object);
    };
    auto succeeded = [](const juce::var& value) { return static_cast<bool>(value["success"]); };
    auto wait = [&](UserLibraryCatalog& catalog) {
        juce::var result; const auto deadline = juce::Time::getMillisecondCounterHiRes() + 5000;
        do { result = catalog.request(input("query")); if (!static_cast<bool>(result["scanning"])) return result; juce::Thread::sleep(10); } while (juce::Time::getMillisecondCounterHiRes() < deadline);
        return result;
    };
    {
        UserLibraryCatalog catalog(catalogFile);
        check("library_empty_catalog", succeeded(catalog.request(input("query"))), "Absent catalogs initialise without scanning or opening devices.");
        catalog.request(input("addRoot", root.getFullPathName())); catalog.request(input("addRoot", root.getFullPathName()));
        catalog.request(input("addRoot", nested.getFullPathName()));
        catalog.request(input("scan")); const auto result = wait(catalog);
        check("library_path_dedup", result["roots"].size() == 2 && static_cast<int>(result["total"]) == 1 && !static_cast<bool>(result["scanning"]), "Repeated and overlapping roots index a Unicode path once; unrelated extensions are excluded.");
        auto annotate = input("annotate", audio.getFullPathName()); annotate.getDynamicObject()->setProperty("favorite", true);
        annotate.getDynamicObject()->setProperty("tags", juce::Array<juce::var> { "Drums", "Quiet" });
        check("library_annotation_saved", succeeded(catalog.request(annotate)), "Favourites and tags persist with a checked atomic catalog write.");
        auto query = input("query"); query.getDynamicObject()->setProperty("query", "drums quiet"); query.getDynamicObject()->setProperty("favoritesOnly", true);
        check("library_search_tags", static_cast<int>(catalog.request(query)["total"]) == 1, "Search requires all terms and honours favourites.");
        annotate.getDynamicObject()->setProperty("tags", juce::Array<juce::var> { juce::String::repeatedString("x", 33) });
        check("library_bad_tags_rejected", !succeeded(catalog.request(annotate)), "Invalid annotations cannot replace the saved catalog.");
        {
            UserLibraryCatalog stale(catalogFile); stale.request(input("query"));
            annotate.getDynamicObject()->setProperty("tags", juce::Array<juce::var> { "Latest" });
            catalog.request(annotate);
            const auto committed = catalogFile.loadFileAsString();
            check("library_external_edit_protection", !succeeded(stale.request(annotate)) && catalogFile.loadFileAsString() == committed,
                "An owner with an older disk snapshot cannot overwrite a later atomic publication.");
            annotate.getDynamicObject()->setProperty("tags", juce::Array<juce::var> { "Drums", "Quiet" }); catalog.request(annotate);
        }
        audio.appendText("changed size");
        check("library_changed_status", catalog.request(input("query"))["entries"][0]["status"].toString() == "changed", "Result stat checks detect changed files without decoding them.");
        catalog.request(input("scan")); wait(catalog);
        audio.deleteFile();
        check("library_missing_status", catalog.request(input("query"))["entries"][0]["status"].toString() == "missing", "Missing paths remain discoverable with their annotations.");
        const auto ticket = catalog.currentGeneration(); catalog.cancel();
        check("library_queued_cancel", !succeeded(catalog.request(input("scan"), ticket)), "Cancel also retires scans queued before their worker starts.");
    }
    {
        UserLibraryCatalog recalled(catalogFile); const auto result = recalled.request(input("query"));
        check("library_restart_recall", succeeded(result) && result["roots"].size() == 2 && result["entries"][0]["favorite"] == juce::var(true)
            && result["entries"][0]["tags"].size() == 2, "A new catalog owner recalls roots, missing paths and user metadata.");
        recalled.request(input("removeRoot", root.getFullPathName()));
        check("library_overlapping_root_removal", static_cast<int>(recalled.request(input("query"))["total"]) == 1, "Removing one root preserves entries covered by a remaining nested root.");
        recalled.request(input("removeRoot", nested.getFullPathName()));
        check("library_root_removal", static_cast<int>(recalled.request(input("query"))["total"]) == 0, "Removing the last covering root retires its index and annotations, never its media.");
    }
    {
        juce::WaitableEvent reached, release; const auto cancelledFile = directory.getChildFile("library-cancelled.json"); cancelledFile.deleteFile();
        audio.replaceWithText("new fixture");
        UserLibraryCatalog catalog(cancelledFile, [&] { reached.signal(); release.wait(3000); });
        catalog.request(input("addRoot", root.getFullPathName())); const auto saved = cancelledFile.loadFileAsString();
        catalog.request(input("scan")); const auto hitGate = reached.wait(3000); catalog.cancel(); release.signal();
        check("library_cancel_before_publication", hitGate && static_cast<int>(catalog.request(input("query"))["total"]) == 0
            && saved == cancelledFile.loadFileAsString(), "Cancellation at the publication latch retains the previous index and disk catalog.");
    }
    const auto unsupported = directory.getChildFile("library-unsupported.json");
    const juce::String future = "{\"format\":\"openstudio-user-library\",\"version\":2,\"roots\":[],\"entries\":[]}";
    unsupported.replaceWithText(future);
    { UserLibraryCatalog catalog(unsupported); check("library_future_preserved", !succeeded(catalog.request(input("addRoot", root.getFullPathName()))) && unsupported.loadFileAsString() == future, "Unknown versions fail closed without overwriting the catalog."); }
    unsupported.replaceWithText("{broken");
    bool malformedRejected = false;
    { UserLibraryCatalog catalog(unsupported); malformedRejected = !succeeded(catalog.request(input("query"))) && unsupported.loadFileAsString() == "{broken"; }
    const auto deep = juce::String::repeatedString("[", 65) + "0" + juce::String::repeatedString("]", 65);
    unsupported.replaceWithText(deep);
    { UserLibraryCatalog catalog(unsupported); malformedRejected = malformedRejected && !succeeded(catalog.request(input("query"))) && unsupported.loadFileAsString() == deep; }
    const auto trailing = future.replace("\"version\":2", "\"version\":1") + "trailing"; unsupported.replaceWithText(trailing);
    { UserLibraryCatalog catalog(unsupported); malformedRejected = malformedRejected && !succeeded(catalog.request(input("query"))) && unsupported.loadFileAsString() == trailing; }
    const unsigned char invalidUTF8[] { 0xc3, 0x28 }; unsupported.replaceWithData(invalidUTF8, sizeof(invalidUTF8));
    const auto invalidHash = juce::SHA256(unsupported).toHexString();
    { UserLibraryCatalog catalog(unsupported); check("library_malformed_preserved", malformedRejected && !succeeded(catalog.request(input("query"))) && juce::SHA256(unsupported).toHexString() == invalidHash,
        "Malformed, excessive-depth, trailing-data and invalid-UTF8 catalogs fail before recursive parsing/publication and remain intact for recovery."); }
    const auto pages = directory.getChildFile("library-pages"); pages.createDirectory();
    for (int i = 0; i < 103; ++i) pages.getChildFile("page-" + juce::String(i).paddedLeft('0', 3) + ".wav").replaceWithText("metadata fixture");
    const auto pagingFile = directory.getChildFile("library-paging.json"); pagingFile.deleteFile();
    { UserLibraryCatalog catalog(pagingFile); catalog.request(input("addRoot", pages.getFullPathName())); catalog.request(input("scan")); const auto first = wait(catalog);
        auto next = input("query"); next.getDynamicObject()->setProperty("offset", 100); const auto last = catalog.request(next);
        check("library_bounded_paging", first["entries"].size() == 100 && static_cast<int>(first["total"]) == 103 && last["entries"].size() == 3,
            "Queries publish at most 100 stable, path-ordered rows, retaining the total for navigation."); }
}
