        auto deliveryControls=object();put(deliveryControls,"version",1);put(deliveryControls,"emphasis","strong");put(deliveryControls,"pauseMs",250);
        {
            const auto once=juce::JSON::parse(R"({"version":1,"substitutions":[{"from":"read","to":"reed"},{"from":"read","to":"red","occurrence":2}],"spokenText":"reed red","emphasis":"none","pauseMs":0})");
            check("speech_scoped_occurrence",speechScript(once,"read read","windows-local")["spokenText"].toString()=="reed red");
        }
        auto replacement=object();put(replacement,"from","Open Studio");put(replacement,"to","Open Stoodio");put(deliveryControls,"substitutions",juce::Array<juce::var>{replacement});
        const juce::String deliveryText="Open Studio.\nOne, two, three.";put(deliveryControls,"spokenText","Open Stoodio.\nOne, two, three.");
        check("speech_script_plain_substitution",speechScript(deliveryControls,deliveryText,"windows-local")["spokenText"]==deliveryControls["spokenText"]);
        auto wrongScript=deliveryControls.clone();put(wrongScript,"spokenText","different");check("speech_script_tampered_preview_rejected",rejected([&]{speechScript(wrongScript,deliveryText,"windows-local");}));
        check("speech_clone_emphasis_rejected",rejected([&]{speechScript(deliveryControls,deliveryText,"qwen3-local");}));
        const auto deliveryXml=stockSpeechSsml(deliveryControls,"en-US");check("speech_ssml_contains_bounded_controls",deliveryXml.contains("<emphasis level=\"strong\">")&&deliveryXml.contains("time=\"250ms\""));
        auto escapedScript=deliveryControls.clone();put(escapedScript,"spokenText","A < B & C");put(escapedScript,"substitutions",juce::Array<juce::var>{});const auto safeScript=speechScript(escapedScript,"A < B & C","windows-local");
        check("speech_ssml_escapes_script_text",stockSpeechSsml(safeScript,"en-US").contains("&lt;")&&stockSpeechSsml(safeScript,"en-US").contains("&amp;"));
        {
            const juce::String words = "lead & lead\r\nagain";
            auto directed = juce::JSON::parse(R"({"version":2,"substitutions":[],"emphasis":"none","pauseMs":125,"wordCues":[{"word":"lead","occurrence":2,"ipa":"led","pauseAfterMs":600},{"word":"lead","occurrence":1,"ipa":"lid"}]})");
            put(directed, "spokenText", words);
            const auto normalized = speechScript(directed, words, "windows-local");
            const auto xml = stockSpeechSsml(normalized, "en-US");
            check("speech_word_occurrences_are_ordered_and_escaped",
                  static_cast<int>(normalized["wordCues"][0]["occurrence"]) == 1
                  && xml.contains("ph=\"lid\">lead</phoneme> &amp; <phoneme") && xml.contains("ph=\"led\">lead</phoneme>")
                  && xml.indexOf("600ms") > xml.indexOf("ph=\"led\"") && xml.indexOf("125ms") > xml.indexOf("600ms"));
            check("speech_word_controls_reject_other_voices", rejected([&] { stockSpeechSsml(normalized, "en-GB"); }));
            check("speech_word_controls_reject_cloning", rejected([&] { speechScript(directed, words, "qwen3-local"); }));
            auto invalidWordControls = directed.clone();
            put(invalidWordControls["wordCues"].getArray()->getReference(0), "occurrence", 1);
            check("speech_word_controls_reject_duplicate_targets", rejected([&] { speechScript(invalidWordControls, words, "windows-local"); }));
            put(invalidWordControls["wordCues"].getArray()->getReference(0), "occurrence", 3);
            check("speech_word_controls_reject_missing_target", rejected([&] { speechScript(invalidWordControls, words, "windows-local"); }));
            invalidWordControls = directed.clone();
            put(invalidWordControls["wordCues"].getArray()->getReference(0), "pauseAfterMs", 2001);
            check("speech_word_pause_bounds_checked", rejected([&] { speechScript(invalidWordControls, words, "windows-local"); }));
            invalidWordControls = directed.clone();
            put(invalidWordControls["wordCues"].getArray()->getReference(0), "emotion", "sad");
            check("speech_word_controls_reject_unknown_directions", rejected([&] { speechScript(invalidWordControls, words, "windows-local"); }));
            put(invalidWordControls, "version", 1);
            check("speech_word_controls_reject_legacy_schema", rejected([&] { speechScript(invalidWordControls, words, "windows-local"); }));
        }
        auto deliveryRequest=options.clone();put(deliveryRequest,"requestId",juce::Uuid().toString());put(deliveryRequest,"script",deliveryControls);put(deliveryRequest,"text",deliveryText);deliveryRequest["cue"].getDynamicObject()->setProperty("text",deliveryText);
        const auto delivered=synthesizeAt(directory,deliveryRequest,cancelled);check("speech_real_ssml_generates_and_retains_controls",static_cast<bool>(delivered["success"])&&delivered["job"]["script"]["spokenText"]==deliveryControls["spokenText"]&&delivered["job"]["script"]["emphasis"]==deliveryControls["emphasis"]&&delivered["job"]["script"]["pauseMs"]==deliveryControls["pauseMs"]);
        auto batchOptions=object();put(batchOptions,"projectId",options["projectId"]);put(batchOptions,"batchId",juce::Uuid().toString());
        auto batchRequest=options.clone();put(batchRequest,"provider","windows-local");auto batchSnapshot=object();put(batchSnapshot,"cue",batchRequest["cue"]);auto batchEntry=object();put(batchEntry,"options",batchRequest);put(batchEntry,"snapshot",batchSnapshot);
        put(batchOptions,"entries",juce::Array<juce::var>{batchEntry,batchEntry.clone()});
        const auto queuedBatch=batchLibraryAt(directory,"speechBatchCreate",batchOptions)["batch"];check("speech_batch_prepares_distinct_requests",queuedBatch["entries"].size()==2&&queuedBatch["entries"][0]["options"]["requestId"]!=queuedBatch["entries"][1]["options"]["requestId"]);
        check("speech_batch_duplicate_id_rejected",rejected([&]{batchLibraryAt(directory,"speechBatchCreate",batchOptions);}));
        put(batchOptions,"entries",queuedBatch["entries"]);const auto pausedBatch=runBatchAt(directory,batchOptions,stopped);check("speech_batch_cancel_before_start_preserves_queue",pausedBatch["batch"]["entries"][0]["state"].toString()=="queued");
        const auto completedBatch=runBatchAt(directory,batchOptions,cancelled)["batch"];check("speech_batch_sequential_requests_complete",completedBatch["entries"][0]["state"].toString()=="done"&&completedBatch["entries"][1]["state"].toString()=="done");
        put(batchOptions,"entries",completedBatch["entries"]);const auto repeatedBatch=runBatchAt(directory,batchOptions,cancelled)["batch"];check("speech_batch_resume_does_not_regenerate_completed",juce::JSON::toString(repeatedBatch)==juce::JSON::toString(completedBatch));
        auto staleBatch=batchOptions.clone();put(staleBatch,"entries",queuedBatch["entries"]);check("speech_batch_stale_review_rejected",rejected([&]{runBatchAt(directory,staleBatch,cancelled);}));
        const auto batchAudio=jobFolder(directory,completedBatch["entries"][0]["options"]).getChildFile("audio.wav");
        check("speech_batch_forget_preserves_audio",static_cast<bool>(batchLibraryAt(directory,"speechBatchForget",batchOptions)["success"])&&batchAudio.existsAsFile());
        auto recoveryBatch=completedBatch.clone();put(recoveryBatch,"batchId",juce::Uuid().toString());auto recoveryOptions=batchOptions.clone();put(recoveryOptions,"batchId",recoveryBatch["batchId"]);
        put(recoveryBatch["entries"].getArray()->getReference(0),"state","running");saveBatch(batchFile(directory,recoveryOptions),recoveryBatch);put(recoveryOptions,"entries",recoveryBatch["entries"]);
        const auto recoveredBatch=runBatchAt(directory,recoveryOptions,cancelled)["batch"];check("speech_batch_recovers_publication_before_queue_commit",recoveredBatch["entries"][0]["state"].toString()=="done"&&recoveredBatch["entries"][0]["options"]["requestId"]==completedBatch["entries"][0]["options"]["requestId"]);
        saveBatch(batchFile(directory,recoveryOptions),recoveryBatch);const auto retriedPublished=batchLibraryAt(directory,"speechBatchRetry",recoveryOptions)["batch"];
        check("speech_batch_retry_keeps_already_published_identity",retriedPublished["entries"][0]["options"]["requestId"]==completedBatch["entries"][0]["options"]["requestId"]&&retriedPublished["entries"][0]["state"].toString()=="done");
        auto failedBatchOptions=batchOptions.clone();put(failedBatchOptions,"batchId",juce::Uuid().toString());auto badBatchEntry=batchEntry.clone();auto badBatchRequest=batchRequest.clone();put(badBatchRequest,"voiceId","missing-qa-voice");put(badBatchEntry,"options",badBatchRequest);put(failedBatchOptions,"entries",juce::Array<juce::var>{badBatchEntry,batchEntry});
        const auto badQueued=batchLibraryAt(directory,"speechBatchCreate",failedBatchOptions)["batch"];put(failedBatchOptions,"entries",badQueued["entries"]);
        check("speech_batch_stops_on_first_failure",rejected([&]{runBatchAt(directory,failedBatchOptions,cancelled);}));
        const auto badJournal=batchLibraryAt(directory,"speechBatchGet",failedBatchOptions)["batch"];
        check("speech_batch_failure_preserves_later_queue",badJournal["entries"][0]["state"].toString()=="error"&&badJournal["entries"][1]["state"].toString()=="queued"&&!jobFolder(directory,badJournal["entries"][1]["options"]).exists());
        const auto explicitRetry=batchLibraryAt(directory,"speechBatchRetry",failedBatchOptions)["batch"];
        check("speech_batch_explicit_retry_uses_new_identity",explicitRetry["entries"][0]["state"].toString()=="queued"&&explicitRetry["entries"][0]["options"]["requestId"]!=badJournal["entries"][0]["options"]["requestId"]&&jobFolder(directory,badJournal["entries"][0]["options"]).getChildFile("job.json").existsAsFile());
        auto overflowBatch=batchOptions.clone();put(overflowBatch,"batchId",juce::Uuid().toString());juce::Array<juce::var> tooMany;for(int i=0;i<17;++i)tooMany.add(batchEntry);put(overflowBatch,"entries",tooMany);
        check("speech_batch_queue_bound",rejected([&]{batchLibraryAt(directory,"speechBatchCreate",overflowBatch);}));
