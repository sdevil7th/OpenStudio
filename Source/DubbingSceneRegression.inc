// Runs an offline fixture through the same named playback bindings and video packager used by the editor.
static juce::var runDubbingScene(const juce::File& fixture, const juce::File& resultFile)
{
    const auto spec=juce::JSON::parse(fixture);
    auto result=juce::var(new juce::DynamicObject());
    auto& report=*result.getDynamicObject();
    // A failed native fixture should still identify the last reached stage.
    auto stage=[&](const char* name){
        report.setProperty("stage",name);
        resultFile.replaceWithText(juce::JSON::toString(result));
    };
    stage("prepare");
    if(!spec["clips"].isArray() || !spec["plan"].isObject()) return result;
    // The engine owns large prepared audio buffers. Keep it off the small
    // Windows headless entry stack, as in the media-preview regression.
    auto owner=std::make_unique<AudioEngine>(AudioEngine::DeviceStartup::offline);
    auto& engine=*owner;
    stage("tracks");
    juce::StringArray tracks;
    for(const auto& clip:*spec["clips"].getArray()){
        const auto track=clip["trackId"].toString();
        if(!tracks.contains(track)){
            stage("add_track");
            if(engine.addTrack(track,"audio")!=track)return result;
            engine.setTrackVolume(track,0);tracks.add(track);
        }
        if(clip["expected"].isObject()){
            stage("replace");
            const auto replace=[&](const juce::var& expected){return engine.getPlaybackEngine().addClipIfCurrent(juce::File(clip["filePath"].toString()),static_cast<double>(clip["start"]),static_cast<double>(clip["duration"]),track,static_cast<double>(clip["offset"]),0,0,0,clip["clipId"].toString(),{},-1,0,0,expected);};
            auto stale=clip["expected"].clone();stale.getDynamicObject()->setProperty("offset",.123);
            if(replace(stale)||!replace(clip["expected"])||replace(clip["expected"]))return result;
            report.setProperty("checkedReplacement",true);continue;
        }
        stage("clip");
        if(!engine.addPlaybackClip(track,clip["filePath"].toString(),static_cast<double>(clip["start"]),
            static_cast<double>(clip["duration"]),static_cast<double>(clip["offset"]),0,0,0,clip["clipId"].toString())) return result;
    }
    const std::atomic<bool> stop{false};
    const auto work=fixture.getSiblingFile("work");
    work.createDirectory();
    const auto render=[&](const juce::String& source,double start,double end,const juce::File& file,const std::atomic<bool>& cancel,const juce::var& items){
        juce::StringArray ids;
        if(auto* list=items.getArray())for(const auto& i:*list)ids.add(i["clipId"].toString());
        return engine.renderProject(source,start,end,file.getFullPathName(),"wav",48000,32,2,false,false,0,false,ids,[&]{return !cancel.load();},{},0,{},items);
    };
    try{
        stage("delivery");
        const auto delivery=ProductionTools::run("videoExport",spec["plan"],work,stop,render);
        report.setProperty("delivery",delivery);
        stage("preview");
        auto preview=spec["plan"].clone();
        preview.getDynamicObject()->setProperty("start",15.0);
        preview.getDynamicObject()->setProperty("end",18.0);
        const auto audio=ProductionTools::run("dubPreview",preview,work,stop,render);
        const juce::File previewFile(audio["filePath"].toString());
        const auto routeReport = previewFile.getSiblingFile(previewFile.getFileNameWithoutExtension() + "_render_route_report.json");
        const bool rendered=static_cast<bool>(audio["success"]) && previewFile.getSize()>44 && !routeReport.exists();
        ProductionTools::library("dubPreviewRelease",audio);
        const bool previewPassed=rendered && !previewFile.exists() && !routeReport.exists();
        report.setProperty("scopedPreviewReleased",previewPassed);
        bool identityPassed = true;
        if (spec.hasProperty("changedSourceSha256")) {
            // Model a changed WAV without modifying any input file. Each trial
            // retains the live path, clip, track and timing from the passing job.
            stage("changed_source");
            int trials = 0;
            const auto original = preview["deliveryItems"];
            for (int i = 0; i < original.size(); ++i) {
                if (!original[i].hasProperty("sourceSha256")) continue;
                auto stale = original.clone();
                stale[i].getDynamicObject()->setProperty("sourceSha256", spec["changedSourceSha256"]);
                juce::TemporaryFile rejected(".wav");
                if (render("selected_items_master",15.0,18.0,rejected.getFile(),stop,stale)
                    || rejected.getFile().existsAsFile()) identityPassed = false;
                ++trials;
            }
            identityPassed = identityPassed && trials > 0;
            report.setProperty("rejectedChangedSources",identityPassed ? trials : 0);
        }
        report.setProperty("overallPass",static_cast<bool>(delivery["success"]) && previewPassed && identityPassed);
    }catch(const std::exception& e){report.setProperty("error",juce::String::fromUTF8(e.what()));}
    stage("retire");
    owner.reset();
    report.setProperty("stage","complete");
    return result;
}
