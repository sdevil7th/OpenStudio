void videoExportRegression(const juce::File& root, const std::function<void(const char*,bool)>& check) {
    const std::atomic<bool> cancelled {false};
    {
        using namespace VideoDeliverySpace;
        const auto regular = estimate(1920,1080,30*1800,30,16,false,0,false,true,false);
        const auto pcm = Bytes(48000) * 8 * 1800;
        check("video_space_all_seventeen_wavs_and_lossless_movie_audio", regular.destination >= pcm*18
            && regular.workspace >= 1920ll*1080*120*3 && !regular.fits(pcm*16,regular.workspace+admissionMargin,false));
        check("video_space_shared_and_separate_admission",
            regular.fits(regular.destination+admissionMargin,regular.workspace+admissionMargin,false)
            && !regular.fits(regular.destination+admissionMargin,regular.workspace+admissionMargin,true)
            && regular.fits(regular.destination+regular.workspace+admissionMargin,regular.destination+regular.workspace+admissionMargin,true)
            && !regular.fits(regular.destination+admissionMargin,-1,false));
        const auto copyPlan=estimate(1920,1080,300,30,1,true,5000000,false,false,false);
        check("video_space_copy_does_not_charge_an_unused_workspace",copyPlan.workspace==0
            && copyPlan.destination>=5000000+2*48000*8*10 && copyPlan.fits(copyPlan.destination+admissionMargin,0,false));
        const auto uhd=estimate(3840,2160,1800,30,0,false,0,true,true,false);
        check("video_space_uhd_retains_full_picture_allowances",uhd.workspace==3840ll*2160*1800*3 && uhd.destination>uhd.workspace);
        const auto both = uhd.destination + uhd.workspace + admissionMargin;
        check("video_space_uses_separate_workspace_when_both_drives_have_room",
            uhd.selectStaging(uhd.destination + admissionMargin, uhd.workspace + admissionMargin, false)
                == PictureStaging::applicationWorkspace);
        check("video_space_destination_staging_requires_the_full_combined_budget",
            uhd.selectStaging(both, 0, false) == PictureStaging::destination
            && uhd.selectStaging(both - 1, 0, false) == PictureStaging::insufficientSpace
            && uhd.selectStaging(both - 1, both - 1, true) == PictureStaging::insufficientSpace);
        bool overflow=false;try{estimate(1920,1080,30,30,0,true,std::numeric_limits<Bytes>::max(),false,false,false);}
        catch(const std::exception&){overflow=true;}
        check("video_space_copy_size_overflow_rejected",overflow);
        std::atomic<bool> cancel {false};
        Monitor watcher(cancel,[]{return true;});
        cancel.store(true);
        for(int attempt=0;attempt<100 && !watcher.cancellation().load();++attempt)juce::Thread::sleep(10);
        check("video_space_monitor_preserves_explicit_cancellation",watcher.cancellation().load());
    }
    const auto ffmpeg=OpenStudioFFmpeg::findExecutable();
    // The same stream headers describe both fixtures. A genuinely delayed VFR
    // frame must stay delayed even when its neighbours follow a rounded CFR grid.
    for (const bool delayed : {false, true}) {
        const auto file = root.getNonexistentChildFile("millisecond-clock", ".mkv");
        juce::String timing = "settb=1/1000";
        if (delayed) timing += ",setpts='PTS+if(eq(mod(N,3),2),4,0)'";
        const auto fixture = process({ffmpeg.getFullPathName(), "-v", "error", "-f", "lavfi", "-i",
            "nullsrc=s=16x16:r=30:d=2,geq=lum=32+N:cb=128:cr=128", "-vf", timing, "-output_ts_offset", "10",
            "-fps_mode", "passthrough", "-enc_time_base", "1/1000", "-c:v", "ffv1", file.getFullPathName()}, cancelled);
        bool exact = fixture.exit == 0;
        const auto geometry = linkedDisplayGeometry(file, 0, cancelled);
        for (const double offset : {0., 2./30., .0665, .0668, .0708, .0712}) {
            juce::StringArray args {ffmpeg.getFullPathName(), "-v", "error"};
            addSampledVideoInput(args, file, 0, 10 + offset);
            args.addArray({"-vf", geometry.filters() + videoSamplingFilter(10 + offset, "30"), "-frames:v", "12",
                           "-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:1"});
            const auto frames = process(args, cancelled, 65536);
            exact = exact && frames.exit == 0 && frames.output.getSize() == 12 * 384;
            for (int i = 0; exact && i < 12; ++i) {
                const double wanted = offset + i / 30.;
                int expected = static_cast<int>(std::floor(wanted * 30. + 1e-8));
                if (delayed && expected % 3 == 2 && wanted < (std::round(expected * 1000. / 30.) + 4) / 1000.)
                    --expected;
                exact = static_cast<const unsigned char*>(frames.output.getData())[i * 384] == 32 + expected;
            }
        }
        check(delayed ? "video_millisecond_clock_preserves_true_vfr_delays" : "video_millisecond_clock_preserves_regular_frame_ids", exact);
        // Two adjacent clip endpoints can be only a nanosecond apart in the
        // sampling request and must fall on opposite sides of the same cut.
        const double thirdFrame = delayed ? 10.071 : 10.066666667;
        bool distinct = true;
        for (const int expected : {1, 2}) {
            const auto instant = expected == 1 ? thirdFrame - 1e-9 : thirdFrame;
            juce::StringArray args {ffmpeg.getFullPathName(), "-v", "error"};
            addSampledVideoInput(args, file, 0, instant);
            args.addArray({"-vf", geometry.filters() + videoSamplingFilter(instant, "1000", true), "-frames:v", "1",
                           "-pix_fmt", "yuv420p", "-f", "rawvideo", "pipe:1"});
            const auto frame = process(args, cancelled, 65536);
            distinct = distinct && frame.exit == 0 && frame.output.getSize() == 384
                && static_cast<const unsigned char*>(frame.output.getData())[0] == 32 + expected;
        }
        check(delayed ? "video_vfr_cut_head_and_exclusive_tail_differ" : "video_cfr_cut_head_and_exclusive_tail_differ", distinct);
    }
    // Each source frame carries its index in the luma byte. NUT retains exact
    // timestamps for fractional rates, unlike a millisecond time base.
    for(const auto& inputRate:juce::StringArray{"50","60000/1001","60","50-vfr"}) {
        const bool variable=inputRate=="50-vfr";
        const auto rate=variable?juce::String("50"):inputRate;
        const auto fixture=root.getNonexistentChildFile("video-sampling",".nut");
        const auto pattern="nullsrc=s=16x16:r="+rate+":d=2,geq=lum=32+N:cb=128:cr=128"+
            (variable?juce::String(",select=not(eq(mod(n\\,3)\\,2))"):"");
        const auto made=process({ffmpeg.getFullPathName(),"-v","error","-f","lavfi","-i",pattern,"-fps_mode","vfr",
                                 "-output_ts_offset","10","-c:v","ffv1",fixture.getFullPathName()},cancelled);
        const double sourceRate=inputRate=="60000/1001"?60000./1001.:rate.getDoubleValue();
        bool exact=made.exit==0;
        for(double offset:{0.,.105,.5}){
            juce::StringArray args{ffmpeg.getFullPathName(),"-v","error"};
            addSampledVideoInput(args,fixture,0,10+offset);
            args.addArray({"-vf",videoSamplingFilter(10+offset,"30"),"-frames:v","12","-pix_fmt","yuv420p","-f","rawvideo","pipe:1"});
            const auto raw=process(args,cancelled,65536);
            exact=exact&&raw.exit==0&&raw.output.getSize()==12*384;
            for(int i=0;exact&&i<12;++i){
                int wanted=static_cast<int>(std::floor((offset+i/30.)*sourceRate+1e-7));
                if(variable&&wanted%3==2)--wanted;
                exact=static_cast<const unsigned char*>(raw.output.getData())[i*384]==32+wanted;
            }
        }
        check(("preview_export_presented_frame_at_absolute_time_"+inputRate).toRawUTF8(),exact);
        auto thumbnailOptions = object();
        put(thumbnailOptions,"filePath",fixture.getFullPathName());
        put(thumbnailOptions,"sourceBytes",fixture.getSize());
        put(thumbnailOptions,"sourceModified",fixture.getLastModificationTime().toMilliseconds());
        put(thumbnailOptions,"stream",0);
        put(thumbnailOptions,"thumbnail",true);
        put(thumbnailOptions,"absoluteTimestamp",true);
        const juce::Array<juce::var> times { 10.511, 10.0, 10.105 };
        put(thumbnailOptions,"times",times);
        const auto batch = ProductionTools::library("videoThumbnailBatch",thumbnailOptions);
        bool matching = static_cast<bool>(batch["success"]) && batch["frames"].size()==times.size();
        for (int i=0; matching && i<times.size(); ++i) {
            put(thumbnailOptions,"time",times[i]);
            const auto individual = ProductionTools::library("videoFrame",thumbnailOptions);
            matching = static_cast<bool>(individual["success"]) && batch["frames"][i]["time"]==times[i]
                && batch["frames"][i]["image"]==individual["image"];
        }
        check(("timeline_thumbnail_batch_preserves_order_absolute_time_and_pixels_"+inputRate).toRawUTF8(),matching);
        if (variable) {
            const std::atomic<bool> retired {true};
            check("timeline_thumbnail_precancel_rejects",!static_cast<bool>(ProductionTools::library("videoThumbnailBatch",thumbnailOptions,&retired)["success"]));
            const auto refuses = [&](juce::Array<juce::var> bad) {
                put(thumbnailOptions,"times",bad);
                return !static_cast<bool>(ProductionTools::library("videoThumbnailBatch",thumbnailOptions)["success"]);
            };
            check("timeline_thumbnail_refuses_oversize_invalid_duplicate_and_excessive_span",
                refuses({}) && refuses({0,1,2,3,4,5,6,7,8}) && refuses({0,4.1}) && refuses({1,1}) && refuses({"1",2}));
            put(thumbnailOptions,"times",times);
            put(thumbnailOptions,"sourceBytes",fixture.getSize()+1);
            check("timeline_thumbnail_batch_rejects_replaced_source",!static_cast<bool>(ProductionTools::library("videoThumbnailBatch",thumbnailOptions)["success"]));
        }
    }
    const auto render=[](const juce::String&,double start,double end,const juce::File& file,const std::atomic<bool>& stop,const juce::var&) {
        if(stop.load())return false;
        std::unique_ptr<juce::OutputStream> stream(file.createOutputStream()); juce::WavAudioFormat wav;
        auto writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(48000).withNumChannels(2).withBitsPerSample(32));
        const int samples=static_cast<int>(std::llround((end-start)*48000));juce::AudioBuffer<float> buffer(2,samples);buffer.clear();
        for(const double t:{.1,.5,.9}){const int index=static_cast<int>(std::llround(t*48000));if(index<samples){buffer.setSample(0,index,.5f);buffer.setSample(1,index,-.25f);}}
        return writer&&writer->writeFromAudioSampleBuffer(buffer,0,samples);
    };
    int index=0;
    for(const auto& rate:juce::StringArray{"24/1","25/1","30/1","24000/1001","30000/1001","60000/1001","25/1"}) {
        const auto folder=root.getChildFile("video-export-"+juce::String(index++));folder.createDirectory();
        const auto source=folder.getChildFile("numbered.mkv"),work=folder.getChildFile("work");work.createDirectory();
        const bool vfr=index==7;
        const auto made=process({ffmpeg.getFullPathName(),"-hide_banner","-nostdin","-v","error","-f","lavfi","-i","nullsrc=s=160x90:r="+(vfr?juce::String("50"):rate)+":d=2,geq=lum='32+N':cb=128:cr=128"+(vfr?",select=not(eq(mod(n\\,3)\\,2))":""),"-fps_mode","vfr","-c:v","ffv1","-output_ts_offset","10","-y",source.getFullPathName()},cancelled);
        if(made.exit!=0)fail("Cannot create numbered export fixture.");
        auto p=object();put(p,"filePath",source.getFullPathName());put(p,"sourceBytes",source.getSize());put(p,"sourceModified",source.getLastModificationTime().toMilliseconds());put(p,"videoStream",0);put(p,"width",160);put(p,"height",90);put(p,"start",.2);put(p,"offset",.3);put(p,"duration",.7);put(p,"startTimestamp",10);put(p,"sourceDuration",2);
        auto crop=object();put(crop,"left",.25);put(crop,"right",.75);put(crop,"top",0);put(crop,"bottom",1);put(p,"crop",crop);
        auto o=object();const auto parts=juce::StringArray::fromTokens(rate,"/","");put(o,"parent",folder.getFullPathName());put(o,"name","delivery");put(o,"start",0);put(o,"end",1.1);put(o,"format","mkv");put(o,"pictureMode","encode");put(o,"fpsNumerator",parts[0].getIntValue());put(o,"fpsDenominator",parts[1].getIntValue());put(o,"width",160);put(o,"height",90);put(o,"pictures",juce::Array<juce::var>{p});put(o,"stems",juce::Array<juce::var>{});put(o,"subtitles","");
        if(index==1) {
            auto requested=o.clone();put(requested,"name","storage-probe");
            std::atomic<juce::int64> simulatedBytes {0};
            bool entered=false, observed=false, refused=false;
            const auto simulatedFree=[&](const juce::File&){return simulatedBytes.load();};
            const auto separateDrives = [](const juce::File&, const juce::File&) { return false; };
            const auto destinationSpace = [&](const juce::File& path) -> juce::int64 {
                return path == work ? 0 : simulatedBytes.load();
            };
            auto localStagingRequest = o.clone();
            put(localStagingRequest, "name", "destination-staging");
            simulatedBytes.store(16ll * 1024 * 1024 * 1024);
            auto stem = object();
            put(stem, "id", "dialogue");
            put(localStagingRequest, "stems", juce::Array<juce::var>{stem});
            const auto withDiagnostics = [&](const juce::String& sourceName, double start, double end,
                                             const juce::File& file, const std::atomic<bool>& stop, const juce::var& items) {
                return render(sourceName, start, end, file, stop, items)
                    && file.getSiblingFile(file.getFileNameWithoutExtension() + "_render_route_report.json")
                           .replaceWithText("private path");
            };
            const auto relocated = exportLinkedVideo(localStagingRequest, work, cancelled, withDiagnostics, {}, destinationSpace, separateDrives);
            const auto publishedFolder = folder.getChildFile("destination-staging");
            check("video_destination_staging_publishes_only_finished_files",
                static_cast<bool>(relocated["success"]) && publishedFolder.getChildFile("video.mkv").existsAsFile()
                && publishedFolder.getChildFile("mix.wav").existsAsFile()
                && publishedFolder.getChildFile("stem-01.wav").existsAsFile()
                && publishedFolder.getChildFile("delivery.json").existsAsFile()
                && publishedFolder.getNumberOfChildFiles(juce::File::findFilesAndDirectories) == 4
                && work.getNumberOfChildFiles(juce::File::findFilesAndDirectories) == 0);
            simulatedBytes.store(0);
            const auto interruption=[&](const juce::String&,double,double,const juce::File& audio,const std::atomic<bool>& stop,const juce::var&){
                entered=true;audio.replaceWithText("owned partial WAV");simulatedBytes.store(VideoDeliverySpace::minimumFree-1);
                for(int attempt=0;attempt<150&&!stop.load();++attempt)juce::Thread::sleep(10);
                observed=stop.load();return false;
            };
            try{exportLinkedVideo(requested,work,cancelled,interruption,{},simulatedFree);}catch(const std::exception&){refused=true;}
            check("video_space_regular_refusal_precedes_any_audio_render",refused&&!entered&&!folder.getChildFile("storage-probe").exists());
            simulatedBytes.store(juce::int64(16)*1024*1024*1024);refused=false;
            const auto sentinel=folder.getChildFile("unchanged-neighbour");sentinel.replaceWithText("keep");
            try{exportLinkedVideo(requested,work,cancelled,interruption,{},simulatedFree);}
            catch(const std::exception& e){refused=juce::String(e.what()).contains("low on free space");}
            check("video_space_running_render_stops_and_cleans_only_owned_stage",entered&&observed&&refused
                &&!folder.getChildFile("storage-probe").exists()&&folder.findChildFiles(juce::File::findDirectories,false,".openstudio-video-*").isEmpty()
                &&sentinel.loadFileAsString()=="keep");
            simulatedBytes.store(16ll * 1024 * 1024 * 1024);
            entered = observed = refused = false;
            try { exportLinkedVideo(requested, work, cancelled, interruption, {}, destinationSpace, separateDrives); }
            catch (const std::exception& error) { refused = juce::String(error.what()).contains("low on free space"); }
            check("video_destination_staging_monitors_and_cleans_selected_drive",
                entered && observed && refused && !folder.getChildFile("storage-probe").exists()
                && folder.findChildFiles(juce::File::findDirectories, false, ".openstudio-video-*").isEmpty()
                && sentinel.loadFileAsString() == "keep" && publishedFolder.getChildFile("video.mkv").existsAsFile());
            auto invalid=o.clone();put(invalid,"videoCodec","h264");bool rejected=false;
            try{exportLinkedVideo(invalid,work,cancelled,render,{});}catch(const std::exception&){rejected=true;}
            check("video_export_rejects_mp4_codec_controls_for_lossless_container",rejected&&!folder.getChildFile("delivery").exists());
            auto h264=o.clone();put(h264,"format","mp4");put(h264,"videoCodec","h264");put(h264,"name","h264");put(h264,"width",640);put(h264,"height",360);
            const bool available=static_cast<bool>(videoExportCapabilities()["h264Available"]);
            if(available) {
                const auto h264Work=folder.getChildFile("h264-work");h264Work.createDirectory();
                const auto encoded=exportLinkedVideo(h264,h264Work,cancelled,render,{});
                const auto probed=process({videoProbeExecutable(ffmpeg).getFullPathName(),"-v","error","-show_entries","stream=codec_name,profile","-of","json",encoded["videoPath"].toString()},cancelled);
                const auto metadata=juce::JSON::parse(probed.output.toString());
                check("video_export_explicit_h264_uses_expected_encoder_profile",static_cast<bool>(encoded["success"])&&probed.exit==0&&metadata["streams"][0]["codec_name"].toString()=="h264"&&metadata["streams"][0]["profile"].toString()=="High");
            } else {
                rejected=false;try{exportLinkedVideo(h264,work,cancelled,render,{});}catch(const std::exception&){rejected=true;}
                check("video_export_unavailable_h264_never_silently_changes_codec",rejected&&!folder.getChildFile("h264").exists());
            }
        }
        const auto result=exportLinkedVideo(o,work,cancelled,render,{});check("video_export_rational_rate_publishes_decodable_movie",static_cast<bool>(result["success"]));
        const auto publicReport=juce::JSON::parse(folder.getChildFile("delivery/delivery.json"));
        check("video_delivery_report_omits_local_paths_and_internal_request_fields",publicReport["videoFile"].toString()=="video.mkv"
            &&!publicReport.hasProperty("parent")&&!publicReport.hasProperty("pictures")&&!publicReport.hasProperty("requestId")
            &&!juce::JSON::toString(publicReport).contains(folder.getFileName())&&publicReport["outputStreams"][0]["codec_name"].toString()=="ffv1");
        const juce::File movie(result["videoPath"].toString());const double fps=parts[0].getDoubleValue()/parts[1].getDoubleValue();const int frames=static_cast<int>(result["frames"]);
        const auto pixels=process({ffmpeg.getFullPathName(),"-v","error","-i",movie.getFullPathName(),"-map","0:v:0","-pix_fmt","gray","-f","rawvideo","pipe:1"},cancelled,4*1024*1024);
        const auto* data=static_cast<const unsigned char*>(pixels.output.getData());bool aligned=pixels.exit==0&&pixels.output.getSize()==static_cast<size_t>(frames*160*90);
        for(int f=0;aligned&&f<frames;++f){const double t=f/fps;const int actual=data[f*160*90+45*160+80];if(t<.2-1e-8||t>=.9-1e-8)aligned=actual<4;else{int sourceFrame=static_cast<int>(std::floor((.3+t-.2)*(vfr?50:fps)+1e-7));if(vfr&&sourceFrame%3==2)--sourceFrame;const int expected=static_cast<int>(std::round((32+sourceFrame-16)*255.0/219));aligned=std::abs(actual-expected)<=3;}}
        juce::String pixelsDetail; if(!aligned)for(int f=0;f<frames && pixels.output.getSize()>=static_cast<size_t>((f+1)*160*90);++f) pixelsDetail+=juce::String(data[f*160*90+45*160+80])+",";
        check(("video_export_frames_"+juce::String(vfr?"VFR_":"CFR_")+rate+"_bytes_"+juce::String(static_cast<int>(pixels.output.getSize()))+"_"+pixelsDetail).toRawUTF8(),aligned);
        const auto pcm=process({ffmpeg.getFullPathName(),"-v","error","-i",movie.getFullPathName(),"-map","0:a:0","-c:a","pcm_f32le","-f","f32le","pipe:1"},cancelled,4*1024*1024);
        const auto expectedSamples=std::llround(static_cast<double>(result["duration"])*48000);bool audioOK=pcm.exit==0&&pcm.output.getSize()==static_cast<size_t>(expectedSamples*8);
        if(audioOK){const auto* bytes=static_cast<const unsigned char*>(pcm.output.getData());for(juce::int64 sample=0;audioOK&&sample<expectedSamples;++sample){float l=0,r=0;std::memcpy(&l,bytes+sample*8,4);std::memcpy(&r,bytes+sample*8+4,4);const bool pulse=sample==4800||sample==24000||sample==43200;audioOK=std::abs(l-(pulse?.5f:0))<1e-7f&&std::abs(r-(pulse?-.25f:0))<1e-7f;}}
        check(("video_export_pcm_"+rate+"_samples_"+juce::String(static_cast<int>(pcm.output.getSize()/8))+"_expected_"+juce::String(expectedSamples)).toRawUTF8(),audioOK);
        bool rejected=false;try{exportLinkedVideo(o,work,cancelled,render,{});}catch(const std::exception&){rejected=true;}check("video_export_never_overwrites_delivery",rejected);
        put(o,"name","cancelled");std::atomic<bool> stop{false};rejected=false;
        try{exportLinkedVideo(o,work,stop,[&](const juce::String& s,double a,double b,const juce::File& f,const std::atomic<bool>& c,const juce::var& items){const bool ok=render(s,a,b,f,c,items);stop.store(true);return ok;},{});}catch(const std::exception&){rejected=true;}
        check("video_export_cancel_during_audio_never_publishes",rejected&&!folder.getChildFile("cancelled").exists()&&folder.findChildFiles(juce::File::findDirectories,false,".openstudio-video-*").isEmpty());
    }
}
