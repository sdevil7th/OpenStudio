#pragma once
#include "MIDIChaseZones.h"
#include <array>
#include <limits>
#include <vector>

// Control-thread preparation only. Intrusive index lists keep FIFO matching and
// pedal scans proportional to the events/currently sounding notes. Published
// entries are immutable; the audio callback needs no per-note scratch storage.
template<class Entries, class MessageAt>
void prepareMIDINoteLifetimes(Entries& events, MessageAt messageAt)
{
    constexpr auto none = std::numeric_limits<size_t>::max();
    std::array<std::array<size_t,128>,16> first {}, last {};
    for(auto& channel:first)channel.fill(none);
    for(auto& channel:last)channel.fill(none);
    std::array<size_t,16> sounding {}; sounding.fill(none);
    std::array<bool,16> sustain {}, sostenuto {};
    std::array<size_t,16> memberKey {}; memberKey.fill(none);
    MIDIChaseZones zones;
    std::vector<size_t> nextKey(events.size(),none), next(events.size(),none), previous(events.size(),none);
    std::vector<bool> released(events.size(),false), captured(events.size(),false);
    const auto finish = [&](size_t index,size_t channel,double time)
    {
        events[index].soundingEndTime=time;
        if(previous[index]!=none)next[previous[index]]=next[index];else sounding[channel]=next[index];
        if(next[index]!=none)previous[next[index]]=previous[index];
    };
    const auto releaseKey = [&](size_t channel,size_t note,size_t index)
    {
        const auto voice=first[channel][note];
        if(voice==none)return;
        first[channel][note]=nextKey[voice];
        if(first[channel][note]==none)last[channel][note]=none;
        events[voice].noteOffTime=events[index].time;
        events[voice].noteOffEvent=index;
        released[voice]=true;
        if(!sustain[channel]&&!captured[voice])finish(voice,channel,events[index].time);
    };
    for(size_t index=0;index<events.size();++index)
    {
        auto& event=events[index];const auto& message=messageAt(event);
        if(message.getChannel()<1||message.getChannel()>16)continue;
        const auto channel=static_cast<size_t>(message.getChannel()-1);
        if(message.isNoteOn())
        {
            const auto note=static_cast<size_t>(message.getNoteNumber());
            if(zones.member(channel))
            {
                // A new finger on an occupied member implicitly lifts the old
                // key. Its own pedal tail may survive the incoming note.
                if(memberKey[channel]!=none) releaseKey(channel,memberKey[channel],index);
                memberKey[channel]=note;
            }
            if(last[channel][note]!=none)nextKey[last[channel][note]]=index;else first[channel][note]=index;
            last[channel][note]=index;
            next[index]=sounding[channel];if(next[index]!=none)previous[next[index]]=index;sounding[channel]=index;
        }
        else if(message.isNoteOff())
        {
            const auto note=static_cast<size_t>(message.getNoteNumber());
            releaseKey(channel,note,index);
            if(memberKey[channel]==note) memberKey[channel]=none;
        }
        else if(message.isController())
        {
            const auto controller=message.getControllerNumber();
            const auto change=zones.control(channel,controller,message.getControllerValue());
            if(!change.receivers)continue;
            const bool allOff=controller>=123;
            for(size_t target=0;target<16;++target)
            {
                if(!(change.receivers & (1u<<target)))continue;
                const bool down=zones.sostenuto(target);
                const bool capture=down&&!sostenuto[target];
                sostenuto[target]=down;
                sustain[target]=zones.sustain(target);
                const bool kill=change.reassigned || controller==120 || (allOff && zones.zoned(target));
                if(kill||allOff)
                {
                    memberKey[target]=none;
                    first[target].fill(none);
                    last[target].fill(none);
                }
                for(size_t voice=sounding[target];voice!=none;)
                {
                    const size_t following=next[voice];
                    if(capture)captured[voice]=!released[voice];
                    if(!down)captured[voice]=false;
                    if((kill||allOff)&&!released[voice])
                    {
                        events[voice].noteOffTime=event.time;
                        events[voice].noteOffEvent=index;
                        released[voice]=true;
                    }
                    if(kill||(released[voice]&&!sustain[target]&&!captured[voice]))finish(voice,target,event.time);
                    voice=following;
                }
            }
        }
    }
}
