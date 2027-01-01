#pragma once
#include "StudioPerformance.h"

namespace {
struct StudioEvent { float frame, type, pitch, value, pressure, slide; };
static_assert(sizeof(StudioEvent)==sizeof(float)*6);
// 256 paired notes, 1,024 per-note points and 256 controller changes.
StudioEvent events[1792];
// Portable gestures are keyed by note in one pattern, not sixteen MIDI ports.
StudioPerformance::VoiceBank<1> studioBank;
}
extern "C" StudioEvent* studioData(unsigned count)
{
    return count <= 1792 ? events : nullptr;
}
extern "C" const float* studioRender(int model, float colour, float vibrato, float glide,
                                    float release, float gain, unsigned frames, unsigned count, float attack, unsigned stereo)
{
    if (!studioData(count) || model<1 || model>18 || !(colour>=0 && colour<=1 &&
        vibrato>=0 && vibrato<=1 && glide>=0 && glide<=400 && release>=20 &&
        release<=(model>=16?10000:1800) && (model<16 || (attack>=10 && attack<=8000)) && gain>=-36 && gain<=0) || stereo>1 || !reserveVoice(frames,1+stereo)) return nullptr;
    auto* right = stereo ? samples+frames : nullptr;
    studioBank.reset();
    studioBank.configure(rate,{model,colour,vibrato,glide,release,gain,attack});
    unsigned cursor = 0;
    for (unsigned i=0;i<count;++i)
    {
        const auto& e = events[i];
        if (!(e.frame>=cursor && e.frame<=frames && e.type>=0 && e.type<=6 &&
              e.pitch>=0 && e.pitch<=127 && e.value>=-48 && e.value<=127 &&
              e.pressure>=0 && e.pressure<=1 && e.slide>=-.5f && e.slide<=.5f)) return nullptr;
        if (e.frame!=std::floor(e.frame) || e.type!=std::floor(e.type) || e.pitch!=std::floor(e.pitch) ||
            (e.type==2 && std::abs(e.value)>2) || (e.type==5 && std::abs(e.value)>48) ||
            (e.type==3 && e.pitch!=0 && e.pitch!=1 && e.pitch!=4 && e.pitch!=11 && e.pitch!=64 &&
                e.pitch!=67 && e.pitch!=74) ||
            ((e.type==3 || e.type==4 || e.type==6) && (e.value!=std::floor(e.value) || e.value<(e.type==4 ? 1.f : 0.f)))) return nullptr;
        const unsigned frame = unsigned(e.frame);
        studioBank.render(samples+cursor,int(frame-cursor),right ? right+cursor : nullptr);
        cursor=frame;
        const int key = int(e.pitch);
        switch (int(e.type))
        {
            case 0: studioBank.noteOff(0,key); break;
            case 1: studioBank.noteOff(0,key,true); break;
            case 2: studioBank.bend(0,e.value); break;
            case 3: studioBank.control(0,key==0?11:key,int(e.value)); break;
            case 6: studioBank.pressure(0,e.value/127.f); break;
            case 4: studioBank.noteOn(0,key,int(e.value)); break;
            case 5: studioBank.gesture(0,key,e.value,e.pressure,e.slide); break;
        }
    }
    studioBank.render(samples+cursor,int(frames-cursor),right ? right+cursor : nullptr);
    // No unbounded tail beyond a portable pattern's fixed duration.
    const auto fade=std::min(frames,rate/500);
    for (unsigned j=0;j<fade;++j)
    {
        samples[frames-1-j]*=float(j)/fade;
        if (right) right[frames-1-j]*=float(j)/fade;
    }
    return samples;
}

// A worklet owns a dedicated module instance. Allocate its 16-channel state
// once at startup and keep the audio buffer fixed for every output quantum.
#include <new>
namespace {
StudioPerformance::Bank* live = nullptr;
constexpr unsigned quantum = 2048;
}
extern "C" int studioLiveStart(float sr,int model,float colour,float vibrato,float glide,float release,float gain,float attack)
{
    if (!(sr>=8000 && sr<=768000) || model<1 || model>18) return 0;
    if (!live)
    {
        // A live instance must never alias an offline voice's sample arena.
        if (samples) return 0;
        constexpr unsigned bytes=sizeof(StudioPerformance::Bank)+2*quantum*sizeof(float);
        auto* arena=reserveVoice((bytes+sizeof(float)-1)/sizeof(float));
        if (!arena) return 0;
        live=new (arena+2*quantum) StudioPerformance::Bank();
        liveOnly=true;
    }
    live->reset();
    live->configure(sr,{model,colour,vibrato,glide,release,gain,attack});
    return 1;
}
extern "C" void studioGesture(int ch,int key,int delta,int pressure,int slide)
{
    if (!live || delta < -8192 || delta > 8191 || pressure < 0 || pressure > 127 ||
        slide < 0 || slide > 127) return;
    live->gesture(ch,key,48.f*delta/(delta<0?8192.f:8191.f),pressure/127.f,(slide-64)/128.f);
}
// Keep the manager and member wheels separate until each has been scaled.
// Converting the manager to a member data byte first loses travel and clips
// the endpoints when both wheels move in the same direction.
extern "C" void studioBend(int ch,int memberDelta,int managerDelta)
{
    if (!live || memberDelta < -8192 || memberDelta > 8191 ||
        managerDelta < -8192 || managerDelta > 8191) return;
    live->bend(ch,48.f*memberDelta/(memberDelta<0?8192.f:8191.f)
                  +2.f*managerDelta/(managerDelta<0?8192.f:8191.f));
}
extern "C" void studioMidi(int status,int a,int b,int bendRange)
{
    if (!live || status<128 || status>=240 || a<0 || a>127 || b<0 || b>127) return;
    const int ch=status&15;
    switch (status>>4)
    {
        case 8: live->noteOff(ch,a); break;
        case 9: live->noteOn(ch,a,b); break;
        case 10: live->touch(ch,a,b/127.f); break;
        case 11:
            live->control(ch,a,b);
            // The portable recorder explicitly centers its timbre lane
            // on reset. Ordinary desktop MIDI can retain CC74 instead.
            if (a==121) live->control(ch,74,64);
            break;
        case 13: live->pressure(ch,a/127.f); break;
        case 14:
        {
            const int delta=b*128+a-8192;
            live->bend(ch,(bendRange==48?48.f:2.f)*delta/(delta<0?8192.f:8191.f));
            break;
        }
    }
}
extern "C" const float* studioBlock(unsigned frames, unsigned stereo)
{
    if (!live || frames==0 || frames>quantum || stereo>1) return nullptr;
    live->render(samples,int(frames),stereo ? samples+quantum : nullptr);
    return samples;
}
