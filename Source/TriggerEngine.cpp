#include "TriggerEngine.h"
#include "PlaybackEngine.h"
#include "LauncherMIDISource.h"
#include "LauncherStretch.h"
#include <mutex>
#include <array>
#include <algorithm>
#include <cmath>

namespace {
bool number(const juce::var& v, double lo, double hi) { return (v.isInt() || v.isInt64() || v.isDouble()) && std::isfinite(static_cast<double>(v)) && static_cast<double>(v) >= lo && static_cast<double>(v) <= hi; }
int choice(const juce::var& v, const juce::StringArray& names) { return names.indexOf(v.toString()); }
constexpr int noRequest = -3, stopRequest = -2;
constexpr int maxSpans = 256;
struct Source { juce::String id, name, path, error, stream; juce::var clip; std::shared_ptr<LauncherMIDISource> midi; std::shared_ptr<LauncherStretchSource> stretch; std::shared_ptr<LauncherStretchVoice> voice; juce::int64 continuityKey = 0; double duration = 0; int mode = 1, follow = 0; double followBeats = 4; bool playable = false; };
struct Span { int begin = 0, count = 0, slot = 0; double position = 0; bool audible = true; double stopTime = -1; };
struct CaptureRow { int lane = 0, slot = 0; double start = 0, end = 0, offset = 0; bool audible = true; double beatDuration = 0; int pcmOffset = 0; };
struct Lane {
    juce::String track;
    std::array<Source, TriggerEngine::maxSlots> slots;
    int active = -1, request = noRequest, pending = noRequest, spans = 0;
    double dueBeat = 0, position = 0, launchBeat = 0, cycleBeat = 0;
    bool midiRoute = false;
    juce::MidiBuffer midi;
    int emitted = 0;
    std::array<Span, maxSpans> plan;
    juce::AudioBuffer<float> scratch { 2, TriggerEngine::maxBlock };
    std::atomic<int> visibleActive { -1 }, visibleQueued { -1 }, visibleError { 0 };
    std::atomic<bool> visibleStop { false }, preparing { false };
    std::atomic<double> visiblePosition { 0 };
    bool open = false; CaptureRow capture;
};
}
struct TriggerEngine::Grid {
    juce::var document;
    int lanes = 0, scenes = 8;
    bool hasMIDI = false, hasStretch = false;
    static constexpr int captureFramesLimit = 30*LauncherStretchSource::rate;
    juce::AudioBuffer<float> capturePCM;
    std::atomic<int> pcmFrames {0}, stretchLatency {0};
    mutable std::mutex fileMutex;
    mutable juce::File captureFile;
    mutable bool keepCaptureFile = false;
    std::array<Lane, maxTracks> tracks;
    PlaybackEngine player;
    std::array<CaptureRow, maxCaptureRows> journal;
    std::atomic<int> rows { 0 };
    std::atomic<bool> capturing { false }, complete { false }, overflow { false };
    unsigned random = 0x12345678u;
    double captureTempo = 120, captureRate = 48000;
    juce::uint64 captureTempoGeneration = 0;
    std::vector<OfflinePluginTransport::TempoPoint> captureMarkers;
    std::atomic<int> captureError { 0 };
    ~Grid(){
        const auto folder=juce::File::getSpecialLocation(juce::File::userDocumentsDirectory).getChildFile("OpenStudio/Audio/LauncherCaptures");
        if(!keepCaptureFile&&captureFile!=juce::File()&&captureFile.getParentDirectory()==folder&&captureFile.getFileName().startsWith("launcher-"))captureFile.deleteFile();
    }
};
TriggerEngine::~TriggerEngine() = default;
std::shared_ptr<TriggerEngine::Grid> TriggerEngine::prepare(const juce::var& document, const std::atomic<bool>& cancelled, juce::String& error)
{
    try {
        if (!number(document["numTracks"], 0, maxTracks) || !number(document["numSlots"], 1, maxSlots) || !document["slots"].isArray() || !document["trackIds"].isArray()) { error = "Invalid launcher dimensions or track assignments."; return {}; }
        auto grid = std::make_shared<Grid>(); grid->document = document.clone(); grid->lanes = static_cast<int>(document["numTracks"]); grid->scenes = static_cast<int>(document["numSlots"]);
        const auto* matrix = document["slots"].getArray(); const auto* ids = document["trackIds"].getArray();
        if (matrix->size() != grid->lanes || ids->size() != grid->lanes) { error = "Launcher matrix dimensions do not match."; return {}; }
        int occupied=0,stretchRequested=0;
        for(const auto& row:*matrix)if(const auto* cells=row.getArray())for(const auto& cell:*cells)if(!cell.isVoid()&&!cell.isUndefined()){
            ++occupied;if(!cell["stretch"].isVoid())++stretchRequested;
        }
        if(stretchRequested&&(occupied!=1||stretchRequested!=1||grid->lanes!=1)){error="The stretch prototype requires one lane and exactly one populated audio slot.";return {};}
        juce::AudioFormatManager formats; formats.registerBasicFormats(); int populated = 0, midiEvents = 0; juce::StringArray identities, destinations;
        for (int l = 0; l < grid->lanes; ++l) {
            auto& lane = grid->tracks[static_cast<size_t>(l)]; lane.track = (*ids)[l].toString();
            if (lane.track.isNotEmpty() && destinations.contains(lane.track)) { error = "Assign each destination to one launcher lane."; return {}; } destinations.add(lane.track);
            const auto* row = (*matrix)[l].getArray(); if (!row || row->size() != grid->scenes) { error = "Invalid launcher scene row."; return {}; }
            for (int s = 0; s < grid->scenes; ++s) {
                if (cancelled.load()) { error = "Launcher preparation cancelled."; return {}; }
                const auto& value = (*row)[s]; if (value.isVoid() || value.isUndefined()) continue;
                if (++populated > maxPopulated) { error = "A launcher can hold up to 256 slots."; return {}; }
                auto& slot = lane.slots[static_cast<size_t>(s)]; slot.id = value["id"].toString(); slot.name = value["clip"]["name"].toString(); slot.clip = value["clip"].clone(); slot.path = slot.clip["filePath"].toString();
                slot.mode = choice(value["mode"], { "oneShot", "loop", "toggle" }); slot.follow = choice(value["follow"], { "none", "next", "previous", "random", "stop" });
                slot.duration = static_cast<double>(slot.clip["duration"]); slot.followBeats = static_cast<double>(value["followBeats"]);
                if (value["kind"].toString() == "midi")
                {
                    if (!value["stretch"].isVoid() || slot.id.isEmpty() || identities.contains(slot.id) || !number(value["lengthBeats"], .000001, 65536)
                        || (slot.mode != 0 && slot.mode != 1) || slot.follow != 0) { error = "MIDI slots support bounded loop/one-shot beat sources without follow actions."; return {}; }
                    for (int prior = 0; prior < s; ++prior) if (lane.slots[static_cast<size_t>(prior)].id.isNotEmpty() && !lane.slots[static_cast<size_t>(prior)].midi) { error = "A lane cannot mix audio and MIDI slots."; return {}; }
                    slot.duration = static_cast<double>(value["lengthBeats"]); slot.midi = LauncherMIDISource::prepare(value["beatEvents"], slot.duration, error);
                    if (!slot.midi) return {}; midiEvents += juce::jmax(value["beatEvents"].size(), static_cast<int>(slot.midi->events.size()));
                    if (midiEvents > 65536) { error = "A launcher supports up to 65,536 prepared MIDI events."; return {}; }
                    lane.midiRoute = true; grid->hasMIDI = true; lane.midi.ensureSize(131072); identities.add(slot.id);
                    slot.playable = lane.track.isNotEmpty(); if (!slot.playable) slot.error = "Choose a MIDI or instrument destination.";
                    continue;
                }
                if (lane.midiRoute) { error = "A lane cannot mix audio and MIDI slots."; return {}; }
                if (slot.id.isEmpty() || identities.contains(slot.id) || slot.path.isEmpty() || slot.mode < 0 || slot.follow < 0 || !number(slot.clip["duration"], .01, 14400) || !number(slot.clip["offset"], 0, 1e9)
                    || !number(slot.clip["volumeDB"], -60, 12) || !number(slot.clip["fadeIn"], 0, slot.duration) || !number(slot.clip["fadeOut"], 0, slot.duration) || !number(value["followBeats"], .0625, 4096)) { error = "Invalid launcher source, mode, gain or follow timing."; return {}; }
                identities.add(slot.id); slot.stream = "launcher:" + slot.id;
                slot.continuityKey = PlaybackEngine::prepareTrackContinuityKey(slot.stream);
                if (lane.track.isEmpty()) { slot.error = "Choose an audio destination."; continue; }
                std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(juce::File(slot.path)));
                if (!reader || reader->sampleRate < 8000 || reader->sampleRate > 384000 || reader->numChannels < 1 || reader->numChannels > 2
                    || (static_cast<double>(slot.clip["offset"]) + slot.duration) * reader->sampleRate > static_cast<double>(reader->lengthInSamples) + 1.01) { slot.error = "Missing/unreadable mono or stereo audio, or source window beyond file end."; continue; }
                reader.reset();
                const bool stretch=!value["stretch"].isVoid();
                if(stretch){
                    if(value["stretch"]["mode"].toString()!="tempo"||slot.mode!=1||slot.follow!=0
                       ||!number(value["stretch"]["beats"],1,64)||!number(value["stretch"]["downbeatSeconds"],0,slot.duration-.000001)
                       ||slot.duration<.1||slot.duration>8||!slot.clip["launcherStretch"].isVoid()){
                        error=juce::String::fromUTF8("Experimental stretch supports one 0.1–8 second audio loop with 1–64 beats, a valid downbeat and no follows or nested capture.");return {};
                    }
                    grid->hasStretch=true;grid->player.setOfflineSourceReads(true);
                }
                grid->player.addClip(juce::File(slot.path), 0, slot.duration, slot.stream, static_cast<double>(slot.clip["offset"]), static_cast<double>(slot.clip["volumeDB"]),
                    static_cast<double>(slot.clip["fadeIn"]), static_cast<double>(slot.clip["fadeOut"]), slot.id, {}, -1, static_cast<int>(slot.clip["fadeInShape"]), static_cast<int>(slot.clip["fadeOutShape"]));
                std::vector<PlaybackEngine::GainEnvelopePoint> points;
                if (const auto* values = slot.clip["gainEnvelope"].getArray()) {
                    if (values->size() > 16384) { error = "Launcher gain envelope is oversized."; return {}; }
                    double previous = -1;
                    for (const auto& point : *values) { if (!number(point["time"], 0, slot.duration) || !number(point["gain"], 0, 2) || static_cast<double>(point["time"]) <= previous) { error = "Invalid launcher gain envelope."; return {}; }
                        previous = static_cast<double>(point["time"]); points.push_back({ previous, static_cast<float>(point["gain"]) }); }
                }
                if (!points.empty()) grid->player.setClipGainEnvelope(slot.stream, slot.id, points);
                if(stretch){
                    slot.stretch=LauncherStretchSource::prepare(grid->player,slot.stream,slot.continuityKey,slot.duration,
                        static_cast<double>(value["stretch"]["beats"]),static_cast<double>(value["stretch"]["downbeatSeconds"]),cancelled,error);
                    if(!slot.stretch)return {};
                }
                slot.playable = true;
            }
        }
        if(grid->hasStretch){
            if(populated!=1||grid->lanes!=1){error="The stretch prototype requires one lane and exactly one populated audio slot.";return {};}
            grid->capturePCM.setSize(2,Grid::captureFramesLimit);grid->capturePCM.clear();
            grid->player.clearAllClips();
        }
        return grid;
    } catch (const std::exception& e) { error = "Launcher preparation failed: " + juce::String(e.what()); return {}; }
    catch (...) { error = "Launcher preparation failed."; return {}; }
}
std::vector<juce::String> TriggerEngine::routes(const std::shared_ptr<Grid>& grid) { std::vector<juce::String> result; if (grid) for (int l = 0; l < grid->lanes; ++l) result.push_back(grid->tracks[static_cast<size_t>(l)].track); return result; }
bool TriggerEngine::isMIDIRoute(const std::shared_ptr<Grid>& grid, const juce::String& id) { if (grid) for (int l = 0; l < grid->lanes; ++l) if (grid->tracks[static_cast<size_t>(l)].track == id) return grid->tracks[static_cast<size_t>(l)].midiRoute; return false; }
void TriggerEngine::publish(std::shared_ptr<Grid> next, const juce::String& id) {
    std::shared_ptr<Grid> retired;
    { const juce::SpinLock::ScopedLockType guard(lock); finishUnlocked(); retired = std::move(current); current = std::move(next); revision = id; hasClock = false; }
}
void TriggerEngine::reset() { publish({}, {}); std::shared_ptr<Grid> retired; { const juce::SpinLock::ScopedLockType guard(lock); retired = std::move(captureOwner); captureId.clear(); } }
double TriggerEngine::beatAt(double seconds) const { return OfflinePluginTransport::positionAt(seconds, baseTempo.load(), markers).ppq; }
double TriggerEngine::secondsAt(double beat) const {
    const double base = baseTempo.load(); if (markers.empty()) return beat * 60 / base;
    const double first = juce::jmax(0.0, markers.front().timeSeconds), origin = first * base / 60;
    const auto after = std::upper_bound(markers.begin(), markers.end(), beat - origin, [](double b, const auto& p) { return b < p.ppqFromFirstMarker; });
    if (after == markers.begin()) return beat * 60 / base;
    const auto& point = *(after - 1); return point.timeSeconds + (beat - origin - point.ppqFromFirstMarker) * 60 / point.bpm;
}
void TriggerEngine::setTempoMarkers(const juce::String& json) {
    std::vector<OfflinePluginTransport::TempoPoint> next;
    if (const auto parsed = juce::JSON::parse(json); parsed.isArray()) for (const auto& value : *parsed.getArray()) {
        const auto bpm = value.hasProperty("tempo") ? value["tempo"] : value["bpm"];
        if (number(value["time"], 0, 1e9) && number(bpm, 1, 1000)) next.push_back({ static_cast<double>(value["time"]), static_cast<double>(bpm), 0 });
    }
    std::stable_sort(next.begin(), next.end(), [](const auto& a, const auto& b) { return a.timeSeconds < b.timeSeconds; });
    for (size_t i = 1; i < next.size(); ++i) next[i].ppqFromFirstMarker = next[i - 1].ppqFromFirstMarker + (next[i].timeSeconds - next[i - 1].timeSeconds) * next[i - 1].bpm / 60;
    { const juce::SpinLock::ScopedLockType guard(lock); markers.swap(next); ++tempoGeneration; }
}
void TriggerEngine::setBaseTempo(double bpm) { const juce::SpinLock::ScopedLockType guard(lock); if (std::isfinite(bpm) && bpm > 0 && baseTempo.load() != bpm) { baseTempo.store(bpm); ++tempoGeneration; } }
bool TriggerEngine::triggerSlot(int l, int s) { const juce::SpinLock::ScopedLockType guard(lock); if (!current || l < 0 || l >= current->lanes || s < 0 || s >= current->scenes) return false; auto& lane = current->tracks[static_cast<size_t>(l)]; if (!lane.slots[static_cast<size_t>(s)].playable||lane.slots[static_cast<size_t>(s)].stretch) return false; lane.request = lane.active == s && lane.slots[static_cast<size_t>(s)].mode == 2 ? stopRequest : s; lane.visibleQueued.store(lane.request >= 0 ? s : -1); lane.visibleStop.store(lane.request == stopRequest); return true; }
bool TriggerEngine::stopSlot(int l, int s) { const juce::SpinLock::ScopedLockType guard(lock); ++launchGeneration; if (!current || l < 0 || l >= current->lanes) return false; auto& lane = current->tracks[static_cast<size_t>(l)]; lane.preparing.store(false); if (lane.pending == s || lane.request == s) { lane.pending = noRequest; lane.request = noRequest; lane.visibleQueued.store(-1); } if (lane.active == s) { lane.request = stopRequest; lane.visibleStop.store(true); } return true; }
bool TriggerEngine::stopTrack(int l) { const juce::SpinLock::ScopedLockType guard(lock); ++launchGeneration; if (!current || l < 0 || l >= current->lanes) return false; auto& lane = current->tracks[static_cast<size_t>(l)]; lane.preparing.store(false); lane.request = stopRequest; lane.visibleQueued.store(-1); lane.visibleStop.store(lane.active >= 0); return true; }
bool TriggerEngine::triggerScene(int s) { const juce::SpinLock::ScopedLockType guard(lock); if (current&&current->hasStretch) return false; if (!current || s < 0 || s >= current->scenes) return false; for (int l = 0; l < current->lanes; ++l) { auto& lane = current->tracks[static_cast<size_t>(l)]; lane.request = lane.slots[static_cast<size_t>(s)].playable ? s : stopRequest; lane.visibleQueued.store(lane.request >= 0 ? s : -1); lane.visibleStop.store(lane.request == stopRequest && lane.active >= 0); } return true; }
bool TriggerEngine::hasStretchPrototype() const {const juce::SpinLock::ScopedLockType guard(lock);return current&&current->hasStretch;}
bool TriggerEngine::prepareStretchLaunch(int l,int scene,bool wholeScene,double now,const juce::String& expected,const std::function<bool()>& alive){
    std::shared_ptr<Grid> grid;std::shared_ptr<LauncherStretchSource> source;std::vector<OfflinePluginTransport::TempoPoint> tempoPoints;
    double bpm=120,due=0,dueBeat=0;juce::uint64 generation=0,clockGeneration=0;
    {
        const juce::SpinLock::ScopedLockType guard(lock);
        if(!current||!current->hasStretch||revision!=expected||scene<0||scene>=current->scenes||!alive())return false;
        grid=current;if(wholeScene)l=0;if(l!=0)return false;auto& lane=grid->tracks[0];
        auto& slot=lane.slots[static_cast<size_t>(scene)];
        if(!slot.stretch){++launchGeneration;lane.request=stopRequest;lane.preparing.store(false);lane.visibleQueued.store(-1);return wholeScene;}
        if(!slot.playable||lane.active>=0||lane.pending>=0||lane.preparing.load())return false;
        source=slot.stretch;bpm=baseTempo.load();tempoPoints=markers;clockGeneration=tempoGeneration.load();
        const double earliest=juce::jmax(now,hasClock?lastTime:now)+.25;
        const double bar=numerator.load()*4.0/juce::jmax(1,denominator.load());const std::array<double,6> units{0,bar/4,bar/2,bar,bar*2,bar*4};
        const double unit=units[static_cast<size_t>(juce::jlimit(0,5,quantize.load()))];
        dueBeat=unit>0?std::ceil((beatAt(earliest)-1e-8)/unit)*unit:beatAt(earliest);due=secondsAt(dueBeat);
        generation=++launchGeneration;lane.preparing.store(true);lane.visibleQueued.store(scene);lane.visibleError.store(0);
    }
    const auto clock=[&](double time){return OfflinePluginTransport::positionAt(time,bpm,tempoPoints).ppq;};
    auto voice=std::make_shared<LauncherStretchVoice>(source);
    const bool primed=voice->latency()<=9600&&voice->prime(due,clock,alive);
    std::shared_ptr<LauncherStretchVoice> retired;
    {
        const juce::SpinLock::ScopedLockType guard(lock);
        if(current!=grid||revision!=expected||generation!=launchGeneration)return false;
        auto& lane=grid->tracks[0];lane.preparing.store(false);
        if(!primed||!alive()||clockGeneration!=tempoGeneration.load()||bpm!=baseTempo.load()||(hasClock&&lastTime>due+.5/LauncherStretchSource::rate)){
            lane.visibleQueued.store(-1);lane.visibleError.store(!primed?3:5);return false;
        }
        auto& slot=lane.slots[static_cast<size_t>(scene)];retired=std::move(slot.voice);grid->stretchLatency.store(voice->latency());slot.voice=std::move(voice);
        lane.pending=scene;lane.request=noRequest;lane.dueBeat=dueBeat;lane.visibleQueued.store(scene);
    }
    return true;
}
void TriggerEngine::closeCapture(Grid& grid, int l, double time) {
    auto& lane = grid.tracks[static_cast<size_t>(l)]; if (!lane.open) return; lane.open = false; lane.capture.end = time;
    if (time <= lane.capture.start + 1e-9) return;
    lane.capture.beatDuration = beatAt(time) - beatAt(lane.capture.start);
    const int count = grid.rows.load(); if (count >= maxCaptureRows) { grid.overflow.store(true); grid.capturing.store(false); grid.complete.store(true); return; }
    grid.journal[static_cast<size_t>(count)] = lane.capture; grid.rows.store(count + 1, std::memory_order_release);
}
void TriggerEngine::stopUnlocked(Grid& grid, int l, double time) { auto& lane = grid.tracks[static_cast<size_t>(l)]; closeCapture(grid, l, time); lane.active = -1; lane.pending = noRequest; lane.request = noRequest; lane.position = 0; lane.visibleActive.store(-1); lane.visibleQueued.store(-1); lane.visibleStop.store(false); lane.preparing.store(false); lane.visiblePosition.store(0); }
void TriggerEngine::finishUnlocked() { ++midiGeneration; ++launchGeneration; if (!current) return; for (int l = 0; l < current->lanes; ++l) stopUnlocked(*current, l, lastTime); if (current->capturing.exchange(false)) current->complete.store(true, std::memory_order_release); }
void TriggerEngine::stopAll() { const juce::SpinLock::ScopedLockType guard(lock); finishUnlocked(); hasClock = false; }
bool TriggerEngine::startCapture(const juce::String& id) { const juce::SpinLock::ScopedLockType guard(lock); if (!current || id.isEmpty() || captureOwner) return false; captureOwner = current; captureId = id; current->captureTempo = baseTempo.load(); current->captureTempoGeneration = tempoGeneration.load(); current->captureMarkers = markers; current->captureError.store(0); current->pcmFrames.store(0); current->rows.store(0); current->overflow.store(false); current->complete.store(false); current->capturing.store(true); for (int l = 0; l < current->lanes; ++l) current->tracks[static_cast<size_t>(l)].open = false; return true; }
void TriggerEngine::finishCapture() { const juce::SpinLock::ScopedLockType guard(lock); finishUnlocked(); }
bool TriggerEngine::discardCapture(const juce::String& id,bool keepFiles) {
    std::shared_ptr<Grid> retired;{const juce::SpinLock::ScopedLockType guard(lock);if(id!=captureId||(captureOwner&&captureOwner->capturing.load()))return false;retired=std::move(captureOwner);captureId.clear();}
    if(retired){const std::lock_guard<std::mutex> guard(retired->fileMutex);retired->keepCaptureFile=keepFiles;
        const auto folder=juce::File::getSpecialLocation(juce::File::userDocumentsDirectory).getChildFile("OpenStudio/Audio/LauncherCaptures");
        if(!keepFiles&&retired->captureFile!=juce::File()&&retired->captureFile.getParentDirectory()==folder&&retired->captureFile.getFileName().startsWith("launcher-"))retired->captureFile.deleteFile();
        // The prepared grid can record another take. Its next print must never
        // reuse the previous accepted/deleted filename or retention decision.
        retired->captureFile=juce::File();retired->keepCaptureFile=false;}
    return true;
}
void TriggerEngine::process(Grid& grid, double start, int count, double rate, bool playing) {
    for (int l = 0; l < grid.lanes; ++l) { grid.tracks[static_cast<size_t>(l)].midi.clear(); grid.tracks[static_cast<size_t>(l)].emitted = 0; }
    if ((grid.hasMIDI||grid.hasStretch) && grid.capturing.load() && (grid.captureTempo != baseTempo.load() || grid.captureTempoGeneration != tempoGeneration.load())) { grid.captureError.store(1); finishUnlocked(); }
    if (!playing || count > maxBlock || (hasClock && (std::abs(start - lastTime) > 1.1 / rate || lastRate != rate))) { finishUnlocked(); for (int l = 0; l < grid.lanes; ++l) grid.tracks[static_cast<size_t>(l)].spans = 0; hasClock = false; if (!playing || count > maxBlock) return; }
    if(grid.hasStretch){
        const bool edited=hasClock&&(lastBaseTempo!=baseTempo.load()||lastTempoGeneration!=tempoGeneration.load());
        if(rate!=LauncherStretchSource::rate||edited){grid.tracks[0].visibleError.store(rate!=LauncherStretchSource::rate?2:4);if(grid.capturing.load())grid.captureError.store(1);finishUnlocked();grid.tracks[0].spans=0;return;}
    }
    if (grid.capturing.load()) grid.captureRate = rate;
    const double end = start + count / rate;
    const int q = quantize.load(); const double bar = numerator.load() * 4.0 / juce::jmax(1, denominator.load());
    const std::array<double, 6> units { 0, bar / 4, bar / 2, bar, bar * 2, bar * 4 };
    const bool editedClock = hasClock && (lastBaseTempo != baseTempo.load() || lastTempoGeneration != tempoGeneration.load());
    const double currentBeat = beatAt(start), shift = editedClock ? currentBeat - lastBeatEnd : 0;
    for (int l = 0; l < grid.lanes; ++l) {
        auto& lane = grid.tracks[static_cast<size_t>(l)]; lane.spans = 0;
        if (editedClock && lane.midiRoute) {
            if (lane.active >= 0) { lane.cycleBeat += shift; lane.launchBeat += shift; }
            if (lane.pending != noRequest) { const double unit=units[static_cast<size_t>(juce::jlimit(0,5,q))]; lane.dueBeat=unit>0?std::ceil((currentBeat-1e-8)/unit)*unit:currentBeat; }
        }
        if (lane.request != noRequest) { lane.pending = lane.request; lane.request = noRequest; const double beat = beatAt(start), unit = units[static_cast<size_t>(juce::jlimit(0, 5, q))]; lane.dueBeat = unit > 0 ? std::ceil((beat - 1e-8) / unit) * unit : beat; }
        int cursor = 0, transitions = 0;
        const auto resetMIDI = [&](int sample) {
            if (lane.active >= 0) if (const auto& source = lane.slots[static_cast<size_t>(lane.active)]; source.midi)
            {
                for (const auto& event : source.midi->events) if (event.beat == source.duration && event.message.isNoteOff()) lane.midi.addEvent(event.message, sample);
                for (int ch = 0; ch < 16; ++ch) if (source.midi->channels & (1u << ch)) lane.midi.addEvent(juce::MidiMessage::allNotesOff(ch + 1), sample);
            }
        };
        const auto launch = [&](int slot, double time) { resetMIDI(cursor); closeCapture(grid, l, time); lane.active = slot; lane.position = 0; lane.launchBeat = beatAt(time); lane.cycleBeat = lane.launchBeat; };
        while (cursor < count && ++transitions <= maxSpans) {
            const double now = start + cursor / rate;
            if (lane.pending != noRequest && std::round(secondsAt(lane.dueBeat) * rate) <= std::round(now * rate)) { const int requested = lane.pending; lane.pending = noRequest; launch(requested >= 0 ? requested : -1, now); }
            if (lane.active >= 0) {
                const auto& source = lane.slots[static_cast<size_t>(lane.active)];
                const bool follow = source.follow != 0 && beatAt(now) >= lane.launchBeat + source.followBeats - 1e-8;
                const bool eof = (source.midi||source.stretch) ? std::round(secondsAt(lane.cycleBeat + (source.stretch?source.stretch->beats:source.duration)) * rate) <= std::round(now * rate) : lane.position >= source.duration - .5 / rate;
                if (follow) {
                    int target = -1;
                    if (source.follow == 1 || source.follow == 2) for (int n = 1; n < grid.scenes; ++n) { const int index = (lane.active + (source.follow == 1 ? n : grid.scenes - n)) % grid.scenes; if (lane.slots[static_cast<size_t>(index)].playable) { target = index; break; } }
                    if (source.follow == 3) { std::array<int, maxSlots> candidates; int size = 0; for (int s = 0; s < grid.scenes; ++s) if (s != lane.active && lane.slots[static_cast<size_t>(s)].playable) candidates[static_cast<size_t>(size++)] = s; grid.random ^= grid.random << 13; grid.random ^= grid.random >> 17; grid.random ^= grid.random << 5; if (size) target = candidates[grid.random % static_cast<unsigned>(size)]; }
                    launch(target, now); continue;
                }
                if (eof && source.mode != 0) { resetMIDI(cursor); if(!source.stretch)closeCapture(grid, l, now); if(source.stretch){lane.cycleBeat+=source.stretch->beats;lane.position=juce::jmax(0.0,beatAt(now)-lane.cycleBeat)*source.duration/source.stretch->beats;} else if (source.midi) { lane.cycleBeat += source.duration; lane.position = juce::jmax(0.0, beatAt(now) - lane.cycleBeat); } else lane.position = std::fmod(lane.position, source.duration); }
                else if (eof && source.follow == 0) { launch(-1, now); continue; }
            }
            double until = end;
            if (lane.pending != noRequest) until = juce::jmin(until, secondsAt(lane.dueBeat));
            if (lane.active >= 0) {
                const auto& source = lane.slots[static_cast<size_t>(lane.active)];
                if (source.midi||source.stretch) until = juce::jmin(until, secondsAt(lane.cycleBeat + (source.stretch?source.stretch->beats:source.duration)));
                else if (lane.position < source.duration - .5 / rate) until = juce::jmin(until, now + source.duration - lane.position);
                if (source.follow) until = juce::jmin(until, secondsAt(lane.launchBeat + source.followBeats));
            }
            const int samples = juce::jlimit(1, count - cursor, static_cast<int>(std::round(until * rate) - std::round(now * rate)));
            if (lane.active >= 0) {
                const auto& source = lane.slots[static_cast<size_t>(lane.active)]; const bool audible = source.midi != nullptr || source.stretch != nullptr || lane.position < source.duration - .5 / rate;
                lane.plan[static_cast<size_t>(lane.spans++)] = { cursor, samples, lane.active, lane.position, audible, lane.pending==stopRequest?secondsAt(lane.dueBeat):-1 };
                if (source.midi)
                {
                    const auto firstSample = std::round(now * rate), endSample = firstSample + samples;
                    const auto first = std::lower_bound(source.midi->events.begin(), source.midi->events.end(), firstSample,
                        [&](const auto& event, double sample) { return std::round(secondsAt(lane.cycleBeat + event.beat) * rate) < sample; });
                    for (auto event = first; event != source.midi->events.end(); ++event)
                    {
                        const auto at = std::round(secondsAt(lane.cycleBeat + event->beat) * rate);
                        if (at >= endSample || event->beat >= source.duration) break;
                        if (++lane.emitted > 8000) { lane.visibleError.store(1); if (grid.capturing.load()) grid.captureError.store(2); resetMIDI(cursor); stopUnlocked(grid, l, now); break; }
                        lane.midi.addEvent(event->message, cursor + static_cast<int>(at - firstSample));
                    }
                }
                if (grid.capturing.load() && lane.active >= 0) { if (lane.open && lane.capture.audible != audible) closeCapture(grid, l, now); if (!lane.open) { lane.open = true; lane.capture = { l, lane.active, now, now, lane.position, audible, 0, grid.pcmFrames.load() }; } }
                lane.position = source.stretch ? juce::jmax(0.0,beatAt(now+samples/rate)-lane.cycleBeat)*source.duration/source.stretch->beats : source.midi ? juce::jmax(0.0, beatAt(now + samples / rate) - lane.cycleBeat) : lane.position + samples / rate;
            }
            cursor += samples;
        }
        if (cursor < count) { lane.visibleError.store(1); if (lane.midiRoute && grid.capturing.load()) grid.captureError.store(2); resetMIDI(cursor); stopUnlocked(grid, l, start + cursor / rate); }
        lane.visibleActive.store(lane.active); lane.visibleQueued.store(lane.pending >= 0 ? lane.pending : -1); lane.visibleStop.store(lane.pending == stopRequest); lane.visiblePosition.store(lane.position);
    }
    if (grid.captureError.load() && grid.capturing.load()) { for (int l = 0; l < grid.lanes; ++l) closeCapture(grid, l, end); grid.capturing.store(false); grid.complete.store(true); }
    lastTime = end; lastRate = rate; lastBeatEnd = beatAt(end); lastBaseTempo = baseTempo.load(); lastTempoGeneration = tempoGeneration.load(); hasClock = true;
}
TriggerEngine::Block::Block(TriggerEngine& engine, double seconds, int count, double rate, bool playing) : owner(engine), lease(engine.lock), samples(count), sampleRate(rate), blockStart(seconds) { if (lease.isLocked() && engine.current && rate > 0 && count > 0) { grid = engine.current.get(); engine.process(*grid, seconds, count, rate, playing); } }
TriggerEngine::Block::~Block() = default;
void TriggerEngine::Block::replaceAudio(const juce::String& track, juce::AudioBuffer<float>& output, bool mono) const {
    if (!grid || samples > maxBlock) return;
    // Source preparation runs serially on the callback owner before parallel FX.
    // Each lane owns its output scratch; the shared player is never called by workers.
    for (int l = 0; l < grid->lanes; ++l) { auto& lane = grid->tracks[static_cast<size_t>(l)]; if (lane.track != track) continue;
        for (int s = 0; s < lane.spans; ++s) { const auto& span = lane.plan[static_cast<size_t>(s)]; const auto& slot = lane.slots[static_cast<size_t>(span.slot)]; if (slot.midi) continue;
            for (int ch = 0; ch < output.getNumChannels(); ++ch) output.clear(ch, span.begin, span.count);
            if (!span.audible) continue;
            lane.scratch.clear(0, span.count);
            if(slot.stretch){
                bool accepted=slot.voice!=nullptr;int rendered=0;
                for(;rendered<span.count&&accepted;++rendered){
                    const double now=blockStart+static_cast<double>(span.begin+rendered)/sampleRate;
                    if(slot.voice->needsBlock()){
                        const double future=now+slot.voice->outputLatency()/sampleRate;
                        accepted=slot.voice->generate((owner.beatAt(future+LauncherStretchVoice::quantum/sampleRate)-owner.beatAt(future))*slot.voice->framesPerBeat());
                        if(!accepted)break;
                    }
                    auto sample=slot.voice->next();
                    if(span.stopTime>=0){const double remaining=span.stopTime-now;const float fade=static_cast<float>(juce::jlimit(0.0,1.0,remaining*sampleRate/LauncherStretchSource::overlap));sample[0]*=fade;sample[1]*=fade;}
                    if(mono)sample[0]=sample[1]=.5f*(sample[0]+sample[1]);
                    lane.scratch.setSample(0,rendered,sample[0]);lane.scratch.setSample(1,rendered,sample[1]);
                }
                if(!accepted){lane.visibleError.store(3);if(grid->capturing.load())grid->captureError.store(3);owner.stopUnlocked(*grid,l,blockStart+(span.begin+rendered)/sampleRate);}
                if(grid->capturing.load()){
                    const int offset=grid->pcmFrames.load();
                    if(rendered>Grid::captureFramesLimit-offset){grid->captureError.store(3);owner.finishUnlocked();}
                    else{for(int ch=0;ch<2;++ch)grid->capturePCM.copyFrom(ch,offset,lane.scratch,ch,0,rendered);grid->pcmFrames.store(offset+rendered);}
                }
            } else grid->player.fillTrackBuffer(slot.stream, lane.scratch, span.position, span.count, sampleRate, mono, slot.continuityKey);
            for (int ch = 0; ch < juce::jmin(2, output.getNumChannels()); ++ch) output.copyFrom(ch, span.begin, lane.scratch, ch, 0, span.count);
        } return;
    }
}
const juce::MidiBuffer* TriggerEngine::Block::midiFor(const juce::String& track) const { if (grid) for (int l = 0; l < grid->lanes; ++l) { const auto& lane = grid->tracks[static_cast<size_t>(l)]; if (lane.track == track && lane.midiRoute) return &lane.midi; } return nullptr; }
juce::uint64 TriggerEngine::Block::midiEpoch() const { return grid ? owner.midiGeneration : 0; }
void TriggerEngine::Block::midiOverflow(const juce::String& track) { if (grid) for (int l = 0; l < grid->lanes; ++l) if (grid->tracks[static_cast<size_t>(l)].track == track) { grid->tracks[static_cast<size_t>(l)].visibleError.store(1); grid->captureError.store(2); owner.stopUnlocked(*grid, l, owner.lastTime); } }
void TriggerEngine::Block::stopMIDI(const juce::String& track) { if (grid) for (int l=0;l<grid->lanes;++l) { auto& lane=grid->tracks[static_cast<size_t>(l)]; if(lane.track==track&&lane.midiRoute){owner.stopUnlocked(*grid,l,blockStart);lane.midi.clear();} } }
juce::var TriggerEngine::getGridState() const {
    std::shared_ptr<Grid> grid, capture; juce::String id, captureIdentity;
    { const juce::SpinLock::ScopedLockType guard(lock); grid = current; capture = captureOwner; id = revision; captureIdentity = captureId; }
    auto* result = new juce::DynamicObject(); result->setProperty("revision", id); juce::Array<juce::var> states;
    if (grid) for (int l = 0; l < grid->lanes; ++l) { const auto& lane = grid->tracks[static_cast<size_t>(l)]; for (int s = 0; s < grid->scenes; ++s) { const auto& source = lane.slots[static_cast<size_t>(s)]; if (source.id.isEmpty()) continue; auto* value = new juce::DynamicObject(); value->setProperty("trackIndex", l); value->setProperty("slotIndex", s); value->setProperty("clipId", source.id); value->setProperty("state", lane.visibleActive.load() == s ? "playing" : lane.visibleQueued.load() == s ? "queued" : source.error.isNotEmpty() ? "error" : "stopped"); value->setProperty("stopQueued", lane.visibleActive.load() == s && lane.visibleStop.load()); value->setProperty("preparing",lane.preparing.load());
        if(source.stretch){value->setProperty("stretchLatencySamples",grid->stretchLatency.load());value->setProperty("stretchPayloadBytes",source.stretch->pcm.getNumSamples()*8+Grid::captureFramesLimit*8);}
        value->setProperty("position", lane.visibleActive.load() == s ? lane.visiblePosition.load() : 0); value->setProperty("error", source.error.isNotEmpty() ? source.error : lane.visibleError.load()==2?"Experimental stretch requires 48 kHz output. Change the device rate and retry sources.":lane.visibleError.load()==3?juce::String::fromUTF8("Stretch ratio/capacity is outside the prototype bounds; use 0.5–2 input/output rate and capture at most 30 seconds."):lane.visibleError.load()==4?"The tempo map changed during stretch playback. Stop and launch again.":lane.visibleError.load()==5?"Stretch preparation missed its launch boundary or its tempo changed. Launch again.":lane.visibleError.load()?"Launcher transition limit reached.":""); states.add(value); } }
    result->setProperty("slots", states); result->setProperty("captureId", captureIdentity); result->setProperty("capturing", capture && capture->capturing.load()); result->setProperty("captureReady", capture && capture->complete.load()); result->setProperty("captureOverflow", capture && capture->overflow.load()); result->setProperty("captureRows", capture ? capture->rows.load() : 0); result->setProperty("captureError", capture && capture->captureError.load() == 1 ? "Tempo map changed during capture. Discard this take and record another." : capture && capture->captureError.load() == 2 ? "MIDI capture event limit reached. Discard this take and record a shorter performance." : capture && capture->captureError.load()==3 ? "Stretched capture reached its 30-second capacity or processing failed. Discard and capture a shorter performance." : ""); return result;
}
juce::var TriggerEngine::getCapture(bool retainFiles) const {
    std::shared_ptr<Grid> grid; juce::String id; { const juce::SpinLock::ScopedLockType guard(lock); grid = captureOwner; id = captureId; }
    auto* result = new juce::DynamicObject(); result->setProperty("id", id); result->setProperty("ready", grid && grid->complete.load()); juce::Array<juce::var> rows;
    juce::String captureError;
    if(grid&&grid->hasStretch&&grid->complete.load()&&grid->captureError.load()==0&&grid->pcmFrames.load()>0){
        const std::lock_guard<std::mutex> guard(grid->fileMutex);
        if(grid->captureFile==juce::File()){
            const auto folder=juce::File::getSpecialLocation(juce::File::userDocumentsDirectory).getChildFile("OpenStudio/Audio/LauncherCaptures");
            if(folder.createDirectory().failed())captureError="Could not create the stretched capture folder. The take was retained.";
            else {
                const auto file=folder.getChildFile("launcher-"+juce::Uuid().toString()+".wav");juce::TemporaryFile temporary(file);
                bool ok=true;
                struct CheckedStream final:juce::OutputStream{
                    std::unique_ptr<juce::FileOutputStream> file;bool& ok;
                    CheckedStream(std::unique_ptr<juce::FileOutputStream> f,bool& success):file(std::move(f)),ok(success){}
                    ~CheckedStream()override{flush();}
                    bool write(const void* data,size_t bytes)override{const bool result=file->write(data,bytes);ok=ok&&result;return result;}
                    void flush()override{file->flush();ok=ok&&file->getStatus().wasOk();}
                    juce::int64 getPosition()override{return file->getPosition();}
                    bool setPosition(juce::int64 at)override{const bool result=file->setPosition(at);ok=ok&&result;return result;}
                };
                auto fileStream=temporary.getFile().createOutputStream();
                if(!fileStream)ok=false;
                else {
                    std::unique_ptr<juce::OutputStream> stream=std::make_unique<CheckedStream>(std::move(fileStream),ok);juce::WavAudioFormat wav;
                    auto writer=wav.createWriterFor(stream,juce::AudioFormatWriterOptions().withSampleRate(48000).withNumChannels(2).withBitsPerSample(32).withSampleFormat(juce::AudioFormatWriterOptions::SampleFormat::floatingPoint));
                    ok=ok&&writer&&writer->writeFromAudioSampleBuffer(grid->capturePCM,0,grid->pcmFrames.load());if(writer)ok=writer->flush()&&ok;writer.reset();
                }
                if(ok&&temporary.overwriteTargetFileWithTemporary())grid->captureFile=file;
                else captureError="Could not write the stretched take. Check disk space and retry insertion; the take remains in memory.";
            }
        }
        // An insertion intent retains its printed source before any frontend
        // graph/save can reference it. Explicit uninserted discard can release it.
        if(retainFiles&&grid->captureFile!=juce::File()&&captureError.isEmpty())grid->keepCaptureFile=true;
    }
    if (grid && grid->captureError.load()) captureError = "The capture timing, stretch capacity or MIDI state changed. Discard this take and capture again.";
    int totalEvents = 0;
    if (grid && grid->complete.load() && captureError.isEmpty()) {
        TriggerEngine clock; clock.baseTempo.store(grid->captureTempo); clock.markers = grid->captureMarkers;
        for (int i = 0; i < grid->rows.load(); ++i) {
            const auto& row = grid->journal[static_cast<size_t>(i)];
            const auto& lane = grid->tracks[static_cast<size_t>(row.lane)]; const auto& source = lane.slots[static_cast<size_t>(row.slot)];
            auto* value = new juce::DynamicObject(); value->setProperty("trackId", lane.track); value->setProperty("slotId", source.id);
            value->setProperty("clip", source.clip); value->setProperty("start", row.start); value->setProperty("duration", row.end - row.start);
            value->setProperty("sourcePosition", row.offset); value->setProperty("audible", row.audible);
            if(source.stretch){
                auto clip=source.clip.clone();auto* data=clip.getDynamicObject();
                data->setProperty("filePath",grid->captureFile.getFullPathName());data->setProperty("offset",0);data->setProperty("duration",static_cast<double>(grid->pcmFrames.load())/48000);
                data->setProperty("sampleRate",48000);data->setProperty("volumeDB",0);data->setProperty("fadeIn",0);data->setProperty("fadeOut",0);data->setProperty("gainEnvelope",juce::Array<juce::var>());
                auto* provenance=new juce::DynamicObject();provenance->setProperty("version",1);provenance->setProperty("source",source.clip);provenance->setProperty("beats",source.stretch->beats);provenance->setProperty("downbeatSeconds",source.stretch->downbeat);
                provenance->setProperty("loopCrossfadeSamples",LauncherStretchSource::overlap);provenance->setProperty("latencyCompensated",true);data->setProperty("launcherStretch",juce::var(provenance));
                value->setProperty("clip",clip);value->setProperty("sourcePosition",static_cast<double>(row.pcmOffset)/48000);
            }
            if (source.midi) {
                value->setProperty("kind", "midi"); juce::Array<juce::var> events; juce::MidiBuffer chase;
                TrackProcessor::appendScheduledMIDIChaseToBuffer(chase, source.midi->schedule.get(), row.offset, 1.0e9);
                for (const auto event : chase) events.add(LauncherMIDISource::encode(event.getMessage(), 0));
                const auto cycleBeat = clock.beatAt(row.start) - row.offset;
                const auto endBeat = row.offset + row.beatDuration;
                for (const auto& event : source.midi->events) {
                    if (event.beat < row.offset || event.beat > endBeat || (event.beat == endBeat && !event.message.isNoteOff())) continue;
                    const double time = juce::jlimit(0.0, row.end - row.start, clock.secondsAt(cycleBeat + event.beat) - row.start);
                    events.add(LauncherMIDISource::encode(event.message, time));
                }
                chase.clear(); TrackProcessor::appendScheduledMIDIChaseToBuffer(chase, source.midi->schedule.get(), endBeat, 1.0e9);
                for (const auto event : chase) { const auto message = event.getMessage();
                    if (message.isNoteOn()) events.add(LauncherMIDISource::encode(juce::MidiMessage::noteOff(message.getChannel(), message.getNoteNumber()), row.end-row.start)); }
                for (int ch = 0; ch < 16; ++ch) if (source.midi->channels & (1u << ch)) {
                    events.add(LauncherMIDISource::encode(juce::MidiMessage::controllerEvent(ch+1,64,0),row.end-row.start));
                    events.add(LauncherMIDISource::encode(juce::MidiMessage::controllerEvent(ch+1,66,0),row.end-row.start)); }
                totalEvents += events.size();
                if (totalEvents > 65536) { captureError = "MIDI capture exceeds 65,536 events. Discard it and capture a shorter performance."; rows.clear(); delete value; break; }
                value->setProperty("events", events); value->setProperty("duration", row.end-row.start+1.0/grid->captureRate);
            }
            rows.add(juce::var(value));
        }
    }
    result->setProperty("error", captureError);
    result->setProperty("rows", rows); result->setProperty("overflow", grid && grid->overflow.load()); return result;
}
bool TriggerEngine::setSlotClip(int lane, int scene, const juce::String& path, double duration, double offset) {
    juce::var document;
    { const juce::SpinLock::ScopedLockType guard(lock); if (!current || lane < 0 || lane >= current->lanes || scene < 0 || scene >= current->scenes) return false; document = current->document.clone(); }
    auto* clip = new juce::DynamicObject(); clip->setProperty("filePath", path); clip->setProperty("duration", duration); clip->setProperty("offset", offset); clip->setProperty("volumeDB", 0); clip->setProperty("fadeIn", 0); clip->setProperty("fadeOut", 0); clip->setProperty("name", juce::File(path).getFileName());
    auto* slot = new juce::DynamicObject(); slot->setProperty("id", juce::Uuid().toString()); slot->setProperty("clip", juce::var(clip)); slot->setProperty("mode", "oneShot"); slot->setProperty("follow", "none"); slot->setProperty("followBeats", 4);
    document["slots"].getArray()->getReference(lane).getArray()->set(scene, juce::var(slot));
    const std::atomic<bool> cancelled { false }; juce::String error; auto prepared = prepare(document, cancelled, error); if (!prepared) return false; publish(std::move(prepared), juce::Uuid().toString()); return true;
}
bool TriggerEngine::clearSlot(int lane, int scene) {
    juce::var document;
    { const juce::SpinLock::ScopedLockType guard(lock); if (!current || lane < 0 || lane >= current->lanes || scene < 0 || scene >= current->scenes) return false; document = current->document.clone(); }
    document["slots"].getArray()->getReference(lane).getArray()->set(scene, juce::var());
    const std::atomic<bool> cancelled { false }; juce::String error; auto prepared = prepare(document, cancelled, error); if (!prepared) return false; publish(std::move(prepared), juce::Uuid().toString()); return true;
}
