// Persistent preview decoders. Included in ProductionTools' worker-only namespace.
// No decoding, process control or frame storage is accessed from the audio callback.
// Preserve absolute presentation timestamps through demuxer seeks, including
// the preceding keyframe when a requested timestamp falls between frames.
void addSampledVideoInput(juce::StringArray& args, const juce::File& file, int stream, double firstTime, bool mapInput = true) {
    args.addArray({"-copyts","-seek_timestamp","1","-ss",juce::String(std::max(0.0, firstTime-.125),12),
                   "-noaccurate_seek","-noautorotate","-display_rotation:"+juce::String(stream),"0","-protocol_whitelist","file,pipe","-i",file.getFullPathName()});
    if (mapInput) args.addArray({"-map","0:"+juce::String(stream)});
}
juce::String videoSamplingFilter(double firstTime, const juce::String& rate, bool singleInstant = false) {
    // Frame sequences allow for time-base rounding at both ends. A thumbnail
    // can deliberately request the nanosecond immediately before a cut.
    const auto origin = static_cast<juce::int64>(std::llround(firstTime*1.0e9)) + (singleInstant ? 0 : 2);
    return "settb=1/1000000000,setpts=PTS-"+juce::String(origin)+",fps=fps="+rate+":start_time=0:round=up";
}
bool videoDemandJumpsForward(int64_t previous, int64_t wanted, double elapsedMs, double fps) noexcept {
    // Decoder startup and delayed bridge replies do not make clock progress a seek.
    return static_cast<double>(wanted-previous)>std::ceil(std::max(0.0,elapsedMs)*fps/1000.0)+3.0;
}
class VideoPlaybackSession final : private juce::Thread {
public:
    struct Frame { int64_t index, phaseNs; juce::String jpeg; };
    VideoPlaybackSession(const juce::var& options, double initial)
        : juce::Thread("Video picture decode"), file(media(options)), identity(options.clone()) {
        width = static_cast<int>(options["width"]); height = static_cast<int>(options["height"]);
        fps = videoNumber(options["fps"], "preview rate");
        start = videoNumber(options["startTimestamp"], "picture start"); duration = videoNumber(options["duration"], "picture duration");
        stream = static_cast<int>(options["stream"]);
        if (fps < 1 || fps > 240 || width < 1 || height < 1 || width > 8192 || height > 8192 || start < 0 || duration <= 0 || duration > 3600 || start + duration > 86400 || stream < 0 || stream > 1024) fail("Unsupported video preview dimensions/timing.");
        if (file.getSize() != static_cast<juce::int64>(options["sourceBytes"]) || file.getLastModificationTime().toMilliseconds() != static_cast<juce::int64>(options["sourceModified"])) fail("The original video is missing or has changed. Reimport it explicitly.");
        const std::atomic<bool> cancelled{false};
        geometry=linkedDisplayGeometry(file,stream,cancelled);
        width=geometry.width; height=geometry.height;
        const double scale = std::min({1.0, 640.0 / width, 360.0 / height});
        width = std::max(2, static_cast<int>(std::round(width * scale))); height = std::max(2, static_cast<int>(std::round(height * scale)));
        requested=index(initial);
        requestedPhase=phaseNs(initial, static_cast<bool>(options["stoppedSample"]));
        touched.store(juce::Time::getMillisecondCounterHiRes()); startThread();
    }
    ~VideoPlaybackSession() override { signalThreadShouldExit(); notify(); stopThread(-1); }
    bool matches(const juce::var& o) const {
        for (auto key : {"filePath","sourceBytes","sourceModified","stream","fps","startTimestamp","duration","width","height"}) if (identity[key] != o[key]) return false;
        return true;
    }
    juce::var frame(double time, bool stopped) {
        const auto wanted=index(time), phase=phaseNs(time,stopped);
        auto result=object(); put(result,"success",true); put(result,"ready",false); put(result,"requestedTime",time); put(result,"fps",fps);
        put(result,"decoderStarts",starts.load()); put(result,"displayWidth",geometry.width); put(result,"displayHeight",geometry.height); put(result,"hdr10",geometry.hdr10);
        const juce::ScopedLock guard(lock);
        const auto now=juce::Time::getMillisecondCounterHiRes(), previousTouch=touched.exchange(now);
        if(videoDemandJumpsForward(requested,wanted,now-previousTouch,fps))forwardSeek.store(true);
        requested=wanted; requestedPhase=phase; notify();
        if (error.isNotEmpty()) fail(error);
        put(result,"decodedThrough",frames.empty()?juce::int64(-1):static_cast<juce::int64>(frames.back().index));
        for (const auto& f : frames) if (f.index == wanted && f.phaseNs == phase) {
            put(result,"ready",true); put(result,"image",f.jpeg); put(result,"frameTime",sampleTime(f.index,phase));
            put(result,"frameIndex",static_cast<juce::int64>(f.index)); put(result,"decoderStarts",starts.load()); break;
        }
        return result;
    }
private:
    int64_t index(double time) const {
        if (!std::isfinite(time) || time < 0 || time >= duration) fail("Video playhead is outside the picture interval.");
        // Allow only sub-nanosecond arithmetic error at an exact grid boundary.
        return static_cast<int64_t>(std::floor((time + .5e-9) * fps));
    }
    int64_t phaseNs(double time, bool stopped) const {
        // Moving pictures follow a bounded regular clock. A stopped audio
        // sample can land on either side of a genuine off-grid VFR transition.
        return stopped ? std::llround((time-static_cast<double>(index(time))/fps)*1.0e9) : 0;
    }
    double sampleTime(int64_t frameIndex, int64_t phase) const {
        return static_cast<double>(frameIndex)/fps + static_cast<double>(phase)*1.0e-9;
    }
    void run() override {
        OwnedChildProcess child;
        const size_t frameBytes=static_cast<size_t>(width)*static_cast<size_t>(height)*3;
        std::vector<unsigned char> pixels(frameBytes);
        size_t filled=0; int64_t next=-1, decodingPhase=0; double lastProgress=juce::Time::getMillisecondCounterHiRes();
        try {
            while (!threadShouldExit() && juce::Time::getMillisecondCounterHiRes()-touched.load()<5000) {
                int64_t wanted,phase;
                const bool jumped=forwardSeek.exchange(false); bool restart=next<0;
                // Keep draining during normal playback. A fixed 12-frame distance
                // repeatedly killed cold H.264 decoders before their first frame.
                { const juce::ScopedLock guard(lock); wanted=requested; phase=requestedPhase;
                  restart=restart || phase!=decodingPhase || (frames.empty() ? wanted+2<next : wanted<frames.front().index) || (jumped&&wanted>next+12); }
                if (restart) {
                    if (!child.terminateAndWait(1000)) fail("Previous video decoder did not retire.");
                    next=std::max<int64_t>(0,wanted-2); decodingPhase=phase; filled=0;
                    { const juce::ScopedLock guard(lock); frames.clear(); }
                    const auto ffmpeg=OpenStudioFFmpeg::findExecutable();
                    const double firstTime=start+sampleTime(next,decodingPhase);
                    const juce::String filter=geometry.filters()+videoSamplingFilter(firstTime,juce::String(fps,12))+","
                        + geometry.previewScale(juce::String(width)+":"+juce::String(height), false);
                    const juce::String pixelFormat=juce::PixelRGB::indexR==0?"rgb24":"bgr24";
                    // A 640x360 RGB frame is 691,200 bytes. The default Windows
                    // pipe's 4 KiB handoffs can make this producer slower than
                    // real time even when H.264 decoding itself is fast enough.
                    juce::StringArray args{ffmpeg.getFullPathName(),"-hide_banner","-nostdin","-v","quiet","-threads","2","-filter_threads","1"};
                    addSampledVideoInput(args,file,stream,firstTime);
                    args.addArray({"-an","-sn","-dn","-vf",filter,"-pix_fmt",pixelFormat,"-f","rawvideo","pipe:1"});
                    if(!child.start(args,1,{},-1,1024*1024)) fail("Could not start the video decoder.");
                    ++starts; lastProgress=juce::Time::getMillisecondCounterHiRes();
                }
                if (next>wanted+6) { wait(10); continue; }
                const int n=child.readProcessOutput(pixels.data()+filled,static_cast<int>(frameBytes-filled));
                if(n>0) { filled+=static_cast<size_t>(n); lastProgress=juce::Time::getMillisecondCounterHiRes(); }
                if(filled==frameBytes) {
                    // Worker-owned CPU storage: no native/GPU image readback.
                    juce::Image picture(juce::Image::RGB,width,height,false,juce::SoftwareImageType());
                    { juce::Image::BitmapData map(picture,juce::Image::BitmapData::writeOnly);
                      jassert(map.pixelStride==3);
                      for(int y=0;y<height;++y) std::memcpy(map.getLinePointer(y),pixels.data()+static_cast<size_t>(y)*width*3,static_cast<size_t>(width)*3); }
                    juce::MemoryOutputStream encoded; juce::JPEGImageFormat jpeg; jpeg.setQuality(.8f);
                    if(!jpeg.writeImageToStream(picture,encoded)||encoded.getDataSize()>512*1024) fail("Video preview frame exceeded its limit.");
                    Frame frame{next++,decodingPhase,"data:image/jpeg;base64,"+juce::Base64::toBase64(encoded.getData(),encoded.getDataSize())};
                    { const juce::ScopedLock guard(lock); frames.push_back(std::move(frame)); while(frames.size()>16)frames.pop_front(); }
                    filled=0; continue;
                }
                if (!child.isRunning() && n==0) { wait(10); if(wanted>=next) fail("The decoder ended before the requested picture frame."); }
                else if(juce::Time::getMillisecondCounterHiRes()-lastProgress>5000) fail("Video decode stalled. Close and reopen the viewer.");
                else if(n==0) wait(1); // Drain available pipe chunks without sleeping after every 4 KiB.
            }
        } catch(const std::exception& e) { const juce::ScopedLock guard(lock); error=e.what(); }
        while(!child.terminateAndWait(500)) juce::Thread::sleep(10);
    }
    juce::File file; juce::var identity; VideoDisplayGeometry geometry; int width=0,height=0,stream=0; double fps=0,start=0,duration=0;
    int64_t requested=0, requestedPhase=0; // Accessed under lock after the worker starts.
    std::atomic<double> touched{0}; std::atomic<int> starts{0}; std::atomic<bool> forwardSeek{false};
    juce::CriticalSection lock; std::deque<Frame> frames; juce::String error;
};
juce::var videoPlaybackRequest(const juce::String& action,const juce::var& options) {
    static juce::CriticalSection lock;
    struct Entry { std::unique_ptr<VideoPlaybackSession> session; double touched=0; };
    static std::map<juce::String,Entry> sessions;
    const auto client=options["client"].toString();
    if(client.length()!=36 || !client.containsOnly("0123456789abcdef-")) fail("Invalid video viewer identity.");
    const juce::ScopedLock guard(lock); const double now=juce::Time::getMillisecondCounterHiRes();
    for(auto it=sessions.begin();it!=sessions.end();) if(now-it->second.touched>5000) it=sessions.erase(it); else ++it;
    if(action=="videoPlaybackClose") { sessions.erase(client); auto r=object();put(r,"success",true);return r; }
    if(action!="videoPlaybackFrame")fail("Unknown video playback request.");
    const double time=videoNumber(options["time"],"source position");
    auto found=sessions.find(client);
    if(found==sessions.end()) { if(sessions.size()>=2)fail("At most two video viewers can decode at once.");found=sessions.emplace(client,Entry{}).first; }
    auto& entry=found->second; entry.touched=now;
    if(!entry.session || !entry.session->matches(options)) { entry.session.reset(); entry.session=std::make_unique<VideoPlaybackSession>(options,time); }
    auto result=entry.session->frame(time,static_cast<bool>(options["stoppedSample"])); put(result,"transportTime",options["transportTime"]); return result;
}
