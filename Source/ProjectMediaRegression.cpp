#include "ProjectMedia.h"

juce::var ProjectMedia::regression()
{
    const auto root = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("openstudio-media-qa-" + juce::Uuid().toString());
    root.createDirectory(); juce::Array<juce::var> checks;
    const auto check = [&checks](const char* id, bool pass) { auto* item = new juce::DynamicObject(); item->setProperty("id", id); item->setProperty("pass", pass); checks.add(juce::var(item)); };
    const auto one = root.getChildFile(juce::String::fromUTF8("one/同名.wav"));
    const auto two = root.getChildFile(juce::String::fromUTF8("two/同名.wav"));
    one.getParentDirectory().createDirectory(); two.getParentDirectory().createDirectory();
    one.replaceWithText("first media bytes"); two.replaceWithText("second media bytes");
    auto document = juce::JSON::parse(R"({"version":"1.2.0","tracks":[{"id":"track","clips":[{"filePath":"","originalFilePath":""}],"takes":[[{"filePath":""}]],"frozenOriginalClips":[{"filePath":""}],"samplerSamplePath":"","trackFXStates":["opaque-plugin-resource-path"]}],"clipLauncher":{"slots":[[{"clip":{"filePath":""}}]]},"metronomeClickPath":"","metronomeAccentPath":"builtin:click","namAssets":[{"path":"external.nam"}]})");
    auto& track = document["tracks"].getArray()->getReference(0);
    auto& clip = track["clips"].getArray()->getReference(0); clip.getDynamicObject()->setProperty("filePath", one.getFullPathName()); clip.getDynamicObject()->setProperty("originalFilePath", two.getFullPathName());
    (*(*track["takes"].getArray())[0].getArray())[0].getDynamicObject()->setProperty("filePath", two.getFullPathName());
    (*track["frozenOriginalClips"].getArray())[0].getDynamicObject()->setProperty("filePath", one.getFullPathName());
    track.getDynamicObject()->setProperty("samplerSamplePath", two.getFullPathName());
    (*(*document["clipLauncher"]["slots"].getArray())[0].getArray())[0]["clip"].getDynamicObject()->setProperty("filePath", one.getFullPathName());
    document.getDynamicObject()->setProperty("metronomeClickPath", two.getFullPathName());
    auto candidates = juce::JSON::parse(R"([{"id":"candidate","artifact":{"filePath":"","originalPath":"preserved provenance"},"params":{"source":{"filePath":""},"unrelated":{"filePath":"do-not-collect-this"}}},{"id":"pending","params":{"prompt":"no source"}}])");
    (*candidates.getArray())[0]["artifact"].getDynamicObject()->setProperty("filePath", two.getFullPathName());
    (*candidates.getArray())[0]["params"]["source"].getDynamicObject()->setProperty("filePath", one.getFullPathName());
    document.getDynamicObject()->setProperty("aiGenerationHistory", candidates);
    auto stemHistory = juce::JSON::parse(R"([{"id":"stem-request","source":{"filePath":"","offset":2.25,"duration":4.5,"identity":"preserved-identity"},"files":[{"name":"Vocals","filePath":""}],"placements":[{"trackId":"stem-track","clipId":"stem-clip"}]}])");
    stemHistory[0]["source"].getDynamicObject()->setProperty("filePath", one.getFullPathName());
    stemHistory[0]["files"][0].getDynamicObject()->setProperty("filePath", two.getFullPathName());
    document.getDynamicObject()->setProperty("stemSeparations", stemHistory);
    const auto json = juce::JSON::toString(document); const auto source = root.getChildFile("original.osproj"); source.replaceWithText(json);
    const auto result = collect(json, source, root, "Portable"); check("collect_success", static_cast<bool>(result["success"])); check("deduplicates_references_not_basenames", static_cast<int>(result["copied"]) == 2);
    if (static_cast<bool>(result["success"]))
    {
        const auto project = juce::File(result["projectPath"].toString()); const auto saved = juce::JSON::parse(project.loadFileAsString());
        check("legacy_collection_does_not_invent_optional_production_data", !saved.hasProperty("productionDocument"));
        check("relative_marker", saved["mediaPathMode"].toString() == "project-relative-v1");
        const auto first = saved["tracks"][0]["clips"][0]["filePath"].toString(), second = saved["tracks"][0]["clips"][0]["originalFilePath"].toString();
        check("same_name_sources_distinct", first != second && project.getParentDirectory().getChildFile(first).loadFileAsString() == "first media bytes" && project.getParentDirectory().getChildFile(second).loadFileAsString() == "second media bytes");
        const auto moved = root.getChildFile("Moved"); check("move_collection", project.getParentDirectory().moveFileTo(moved));
        const auto movedProject = moved.getChildFile("session.osproj"); const auto loaded = juce::JSON::parse(resolveRelativePaths(movedProject.loadFileAsString(), movedProject));
        check("stem_sources_and_results_follow_portable_collection", juce::File(loaded["stemSeparations"][0]["source"]["filePath"].toString()).isAChildOf(moved)
            && juce::File(loaded["stemSeparations"][0]["files"][0]["filePath"].toString()).isAChildOf(moved));
        check("stem_collection_retains_alignment_and_placement_metadata", static_cast<double>(loaded["stemSeparations"][0]["source"]["offset"]) == 2.25
            && loaded["stemSeparations"][0]["source"]["identity"].toString() == "preserved-identity"
            && loaded["stemSeparations"][0]["placements"][0]["clipId"].toString() == "stem-clip");
        check("portable_identities_retained", loaded["mediaRelinks"].isArray() && loaded["mediaRelinks"].getArray()->size() == 2);
        check("moved_paths_resolve", juce::File(loaded["tracks"][0]["clips"][0]["filePath"].toString()).isAChildOf(moved));
        check("hidden_and_sampler_paths_resolve", loaded["tracks"][0]["takes"][0][0]["filePath"].toString() == loaded["tracks"][0]["samplerSamplePath"].toString());
        check("ai_candidates_and_request_sources_move_with_collection", juce::File(loaded["aiGenerationHistory"][0]["artifact"]["filePath"].toString()).isAChildOf(moved)
            && loaded["aiGenerationHistory"][0]["params"]["source"]["filePath"].toString() == loaded["tracks"][0]["clips"][0]["filePath"].toString());
        check("ai_collection_preserves_provenance_and_unrelated_params", loaded["aiGenerationHistory"][0]["artifact"]["originalPath"].toString() == "preserved provenance"
            && loaded["aiGenerationHistory"][0]["params"]["unrelated"]["filePath"].toString() == "do-not-collect-this");
        check("ai_pending_history_does_not_gain_null_artifacts", !loaded["aiGenerationHistory"][1].getDynamicObject()->hasProperty("artifact")
            && !loaded["aiGenerationHistory"][1]["params"].getDynamicObject()->hasProperty("source"));
        check("metronome_builtin_preserved", loaded["metronomeAccentPath"].toString() == "builtin:click");
        check("opaque_plugin_state_preserved", loaded["tracks"][0]["trackFXStates"][0].toString() == "opaque-plugin-resource-path");
        check("report_names_excluded_assets", moved.getChildFile("collection-report.json").loadFileAsString().contains("external.nam"));
        const auto zip = root.getChildFile("portable.zip"); check("archive_collected_project", archive(movedProject, zip));
        check("archive_refuses_overwrite", !archive(movedProject, zip));
        const auto extracted = root.getChildFile("Extracted"); check("extract_new_directory", unarchive(zip, extracted));
        check("extracted_project_resolves", resolveRelativePaths(extracted.getChildFile("session.osproj").loadFileAsString(), extracted.getChildFile("session.osproj")).isNotEmpty());
        const auto extractedData = juce::JSON::parse(resolveRelativePaths(extracted.getChildFile("session.osproj").loadFileAsString(), extracted.getChildFile("session.osproj")));
        check("recollection_retains_original_identity", extractedData["mediaRelinks"][0]["originalPath"].toString() == loaded["mediaRelinks"][0]["originalPath"].toString());
        check("extract_refuses_existing_directory", !unarchive(zip, extracted));
        auto traversal = saved.clone(); traversal["tracks"][0]["clips"][0].getDynamicObject()->setProperty("filePath", "../outside.wav");
        check("relative_traversal_rejected", resolveRelativePaths(juce::JSON::toString(traversal), movedProject).isEmpty());
    }
    auto missing = document.clone(); missing["tracks"][0]["clips"][0].getDynamicObject()->setProperty("filePath", root.getChildFile("missing.wav").getFullPathName());
    const auto rejected = collect(juce::JSON::toString(missing), source, root, "Missing"); check("missing_reported", !static_cast<bool>(rejected["success"]) && rejected["missing"].isArray());
    check("source_document_unchanged", source.loadFileAsString() == json); check("source_files_unchanged", one.loadFileAsString() == "first media bytes" && two.loadFileAsString() == "second media bytes");
    const auto search = findCandidates(root, { one.getFileName() }); check("recursive_search_preserves_ambiguity", static_cast<bool>(search["success"]) && search["matches"].getProperty(juce::Identifier(one.getFileName().toLowerCase()), juce::var()).getArray()->size() >= 2);
    check("ordinary_json_unchanged", resolveRelativePaths(json, source) == json);
    check("invalid_document_rejected", !static_cast<bool>(collect("{", source, root, "Invalid")["success"]));
    const auto deep = juce::String::repeatedString("[", 80) + juce::String::repeatedString("]", 80);
    check("excessive_json_nesting_rejected", resolveRelativePaths(deep, source).isEmpty());
    one.getSiblingFile(one.getFileName() + ".ospeaks").replaceWithText("peak cache");
    root.getChildFile("unused.wav").replaceWithText("unused"); root.getChildFile("plugin.dll").replaceWithText("plugin"); root.getChildFile("cab.wav").replaceWithText("impulse");
    const auto cleanup = unusedFiles(root, { one.getFullPathName(), root.getChildFile("cab.wav").getFullPathName() });
    bool protectedMissing = true, unusedFound = false;
    for (const auto& item : *cleanup["orphanedFiles"].getArray())
    {
        const auto path = item["path"].toString();
        protectedMissing = protectedMissing && path != one.getFullPathName() && !path.endsWith(".dll") && !path.endsWith(".ospeaks") && !path.endsWith("cab.wav");
        unusedFound = unusedFound || path.endsWith("unused.wav");
    }
    check("cleanup_protects_known_audio_peaks_and_nonmedia", protectedMissing && unusedFound);
    // ZIP timestamps use two-second ticks. Exercise the same relative-document
    // loader used when a user extracts the ZIP outside the app and opens it.
    {
        const auto movie = root.getChildFile("picture.mp4");
        movie.replaceWithText("unchanged");
        const auto timestamp = juce::Time(1783314481000LL);
        movie.setLastModificationTime(timestamp);
        auto portable = juce::JSON::parse(R"({"tracks":[{"clips":[{"linkedVideo":{}}]}]})");
        auto* video = portable["tracks"][0]["clips"][0]["linkedVideo"].getDynamicObject();
        video->setProperty("filePath", movie.getFullPathName());
        video->setProperty("sourceModified", movie.getLastModificationTime().toMilliseconds());
        video->setProperty("sourceBytes", movie.getSize());
        const auto pictureProject = root.getChildFile("video.osproj");
        const auto archiveFile = root.getChildFile("video.zip");
        const auto restored = root.getChildFile("restored");
        const auto session = restored.getChildFile("session.osproj");
        pictureProject.replaceWithText(juce::JSON::toString(portable));
        const auto success = archive(pictureProject, archiveFile) && unarchive(archiveFile, restored);
        check("archive_reopens_with_all_bytes", success && archiveMatches(archiveFile, restored));
        if (success)
        {
            const auto stored = session.loadFileAsString();
            const auto readPicture = [&]
            {
                const auto data = juce::JSON::parse(resolveRelativePaths(stored, session));
                return data["tracks"][0]["clips"][0]["linkedVideo"];
            };
            const auto picture = readPicture();
            const auto extractedFile = juce::File(picture["filePath"].toString());
            const auto rounded = juce::Time(1783314480000LL);
            extractedFile.setLastModificationTime(rounded);
            const auto afterRounding = readPicture();
            check("archive_identical_picture_rebound_after_zip_rounding",
                  extractedFile.hasIdenticalContentTo(movie)
                  && static_cast<juce::int64>(afterRounding["sourceModified"]) == rounded.toMilliseconds()
                  && afterRounding["sourceSha256"].toString() == juce::SHA256(movie).toHexString()
                  && session.loadFileAsString() == stored);
            extractedFile.replaceWithText("different");
            extractedFile.setLastModificationTime(rounded);
            check("archive_different_same_size_picture_stays_changed",
                  extractedFile.getSize() == movie.getSize()
                  && static_cast<juce::int64>(readPicture()["sourceModified"]) != rounded.toMilliseconds()
                  && !archiveMatches(archiveFile, restored));
            const auto partial = root.getChildFile("incomplete.zip");
            const auto prefix = archiveFile.createInputStream();
            auto output = partial.createOutputStream();
            if (prefix && output) output->writeFromInputStream(*prefix, archiveFile.getSize() / 2);
            output.reset();
            check("archive_incomplete_output_fails_validation",
                  partial.getSize() > 0 && !archiveMatches(partial, restored));
        }
    }
    for (const auto* badName : { "../escaped.wav", "media/../../escaped.wav", "media/CON.wav", "C:/absolute.wav", "media/trailing. " })
    {
        const auto badZip = root.getChildFile("bad-" + juce::Uuid().toString() + ".zip");
        juce::ZipFile::Builder builder; builder.addFile(one, 0, badName);
        if (auto stream = badZip.createOutputStream()) { builder.writeToStream(*stream, nullptr); stream.reset(); }
        const auto target = root.getChildFile("Rejected-" + juce::Uuid().toString());
        check("unsafe_zip_path_rejected", !unarchive(badZip, target) && !target.exists());
    }
    root.deleteRecursively();
    auto* report = new juce::DynamicObject(); report->setProperty("checks", checks);
    bool passed = true; for (const auto& entry : checks) passed = passed && static_cast<bool>(entry["pass"]);
    report->setProperty("overallPass", passed); return juce::var(report);
}
