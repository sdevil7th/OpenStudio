#pragma once
#include "TrackProcessor.h"
#include "StudioMidiRouting.h"
#include <array>
#include <cmath>

// Device-free checks of the actual preparation and seek paths. Each test
// inspects the restored stream before it reaches any instrument or MIDI port.
namespace PreparedMPEChaseRegression
{
using Message = juce::MidiMessage;
using Clip = TrackProcessor::ScheduledMIDIClip;
struct Gesture
{
    int wheel = 8192, pressure = 0, slide = 64;
};
struct Result
{
    struct Key
    {
        int on = -1, off = -1, count = 0;
        Gesture finger;
    };
    std::array<Key,128> keys {};
    std::array<Gesture,17> member {};
    std::array<int,17> capture {};
    std::array<int,17> members {};
    std::array<int,17> volume {}, fineVolume {}, hatPedal {};
    int wheelMessages = 0;
    bool valid = true;

    explicit Result(std::vector<Clip> clips, double at=.5, double rate=48000)
    {
        const TrackProcessor::ScheduledMIDISnapshot schedule(std::move(clips));
        juce::MidiBuffer midi;
        midi.ensureSize(131072);
        const auto* storage = midi.data.getRawDataPointer();
        TrackProcessor::appendScheduledMIDIChaseToBuffer(midi,&schedule,at,rate);
        valid = storage == midi.data.getRawDataPointer();
        capture.fill(-1);
        volume.fill(-1);
        fineVolume.fill(-1);
        juce::MidiRPNDetector parser;
        int order = 0;
        for (const auto event : midi)
        {
            const auto m = event.getMessage();
            const auto ch = static_cast<size_t>(m.getChannel());
            valid = valid && event.samplePosition == 0;
            if (m.isPitchWheel()) { member[ch].wheel = m.getPitchWheelValue(); ++wheelMessages; }
            if (m.isChannelPressure()) member[ch].pressure = m.getChannelPressureValue();
            if (m.isController() && m.getControllerNumber()==4) hatPedal[ch] = m.getControllerValue();
            if (m.isController() && m.getControllerNumber()==7) volume[ch] = m.getControllerValue();
            if (m.isController() && m.getControllerNumber()==39) fineVolume[ch] = m.getControllerValue();
            if (m.isController() && m.getControllerNumber()==74) member[ch].slide = m.getControllerValue();
            if (m.isController() && m.getControllerNumber()==66 && m.getControllerValue()>=64) capture[ch] = order;
            if (m.isController())
                if (const auto value = parser.tryParse(m.getChannel(),m.getControllerNumber(),m.getControllerValue()))
                    if (!value->isNRPN && value->parameterNumber==6)
                        members[ch] = value->is14BitValue ? value->value/128 : value->value;
            if (m.isNoteOn())
            {
                auto& key = keys[static_cast<size_t>(m.getNoteNumber())];
                key.on = order;
                ++key.count;
                key.finger = member[ch];
            }
            if (m.isNoteOff()) keys[static_cast<size_t>(m.getNoteNumber())].off = order;
            ++order;
        }
    }
};

struct Timeline
{
    Clip clip;
    Timeline() { clip.duration = 2; }
    void cc(double t,int ch,int number,int value)
    {
        clip.events.push_back({t,Message::controllerEvent(ch,number,value)});
    }
    void zone(double t,int manager,int count)
    {
        cc(t,manager,101,0); cc(t,manager,100,6); cc(t,manager,6,count);
        cc(t,manager,101,127); cc(t,manager,100,127);
    }
    void range(double t,int channel,int semitones)
    {
        cc(t,channel,101,0); cc(t,channel,100,0); cc(t,channel,6,semitones);
    }
    void note(int ch,int key,double start,double end)
    {
        clip.events.push_back({start,Message::noteOn(ch,key,.77f)});
        clip.events.push_back({end,Message::noteOff(ch,key)});
    }
    void gesture(double t,int ch,int wheel,int pressure,int slide)
    {
        clip.events.push_back({t,Message::pitchWheel(ch,wheel)});
        clip.events.push_back({t,Message::channelPressureChange(ch,pressure)});
        cc(t,ch,74,slide);
    }
};

// A receiver for the production MIDI adapter. At full wheel the routed
// pitch directly exposes the range in semitones on either kind of channel.
struct BendProbe
{
    std::array<float,16> pitch {};
    void bend(int ch,float value) { pitch[static_cast<size_t>(ch)] = value; }
    void gesture(int ch,int,float value,float,float) { bend(ch,value); }
    void noteOn(int,int,int) {}
    void noteOff(int,int) {}
    void control(int,int,int) {}
    void touch(int,int,float) {}
    void pressure(int,float) {}
};

inline bool checkRange(const Timeline& timeline,int channel,float expected,float afterDataEntry)
{
    const TrackProcessor::ScheduledMIDISnapshot schedule({timeline.clip});
    juce::MidiBuffer chased;
    chased.ensureSize(8192);
    TrackProcessor::appendScheduledMIDIChaseToBuffer(chased,&schedule,.5,48000);
    for (bool seek : {false,true})
    {
        BendProbe probe;
        StudioMidiRouting<BendProbe> midi(probe);
        const auto apply = [&](const Message& message)
        {
            const auto* data = message.getRawData();
            if (message.getRawDataSize() == 3) midi.message(data[0],data[1],data[2]);
        };
        if (seek)
        {
            for (const auto event : chased) apply(event.getMessage());
        }
        else
        {
            for (const auto& entry : schedule.chronological)
                if (entry.time < .5) apply(schedule.clips[entry.clip].events[entry.event].message);
        }
        apply(Message::pitchWheel(channel,16383));
        apply(Message::noteOn(channel,60,.8f));
        const auto& pitch = probe.pitch[static_cast<size_t>(channel-1)];
        if (std::abs(pitch-expected) > .0001f) return false;
        // This updates the pitch range only if RPN 0 is still selected.
        apply(Message::controllerEvent(channel,6,7));
        if (std::abs(pitch-afterDataEntry) > .0001f) return false;
    }
    return true;
}

template<class Check>
void run(Check check)
{
    bool pedal = true, edge = true, gestures = true, reset = true, clock = true;
    for (const int manager : {1,16})
    {
        const int member = manager==1 ? 2 : 15, other = manager==1 ? 3 : 14;
        Timeline t;
        t.zone(0,manager,2);
        t.cc(.08,manager,64,127);
        t.cc(.09,member,64,0);
        t.note(member,60,.1,.22);
        t.gesture(.17,member,11023,76,101);
        t.note(member,62,.31,1.2);
        t.note(other,64,.15,.29);
        t.gesture(.32,other,3870,19,47); // gesture for a future key
        t.note(8,70,.15,.22); // ordinary MIDI remains independent
        t.cc(.8,manager,64,0);
        const Result first({t.clip});
        const auto& old = first.keys[60];
        const auto& fresh = first.keys[62];
        pedal = pedal && first.valid && old.on>=0 && old.off>old.on && fresh.on>old.off
            && fresh.off<0 && first.keys[64].on>=0 && first.keys[70].on<0;
        const auto pending = first.member[static_cast<size_t>(other)];
        gestures = gestures && old.finger.wheel==11023 && old.finger.pressure==76 && old.finger.slide==101
            && fresh.finger.wheel==8192 && fresh.finger.pressure==0 && fresh.finger.slide==64
            && pending.wheel==3870 && pending.pressure==19 && pending.slide==47;
        for (double rate : {44100.,48000.,96000.})
        {
            const Result boundary({t.clip},.8+.4/rate,rate), after({t.clip},.8+.6/rate,rate);
            clock = clock && boundary.keys[60].on>=0 && after.keys[60].on<0 && after.keys[62].on>=0;
        }
        t.cc(.4,member,121,0);
        const Result local({t.clip});
        t.cc(.42,manager,121,0);
        const Result all({t.clip});
        reset = reset && local.keys[60].on>=0 && all.keys[60].on<0 && all.keys[62].on>=0;

        Timeline s;
        s.zone(0,manager,2);
        s.note(member,51,.06,.16);
        s.cc(.11,member,66,127);
        s.note(other,55,.17,.27);
        s.cc(.19,manager,66,127);
        s.cc(.21,member,66,0); // the manager keeps the original capture
        s.note(member,53,.27,.37);
        s.note(member,57,.39,1.4);
        const Result held({s.clip});
        const int down = held.capture[static_cast<size_t>(manager)];
        edge = edge && held.valid && held.keys[51].on>=0 && held.keys[51].on<down && held.keys[51].off>down
            && held.keys[55].on>=0 && held.keys[55].on<down && held.keys[55].off>down
            && held.capture[static_cast<size_t>(member)]<0 && held.keys[53].on<0 && held.keys[57].on>down;
    }
    check("mpe_chase_manager_sustain_and_member_reuse",pedal);
    check("mpe_chase_frozen_fresh_and_pending_expression",gestures);
    check("mpe_chase_sostenuto_handover_and_capture_order",edge);
    check("mpe_chase_local_and_manager_reset",reset);
    check("mpe_chase_quantized_pedal_endpoint",clock);
    {
        Timeline kit;
        kit.zone(0,1,2);
        kit.cc(.05,1,4,39);
        kit.cc(.10,2,4,111);
        kit.cc(.12,10,4,95);
        kit.cc(.15,2,121,0);
        const Result local({kit.clip});
        kit.cc(.19,2,4,117);
        kit.cc(.24,1,121,0);
        const Result resetKit({kit.clip});
        check("mpe_chase_hi_hat_pedal_obeys_reset_scope",
              local.valid && local.hatPedal[1]==39 && local.hatPedal[2]==0
              && resetKit.valid && resetKit.hatPedal[1]==0 && resetKit.hatPedal[2]==0
              && resetKit.hatPedal[10]==95);
    }

    Timeline zones;
    zones.zone(0,1,2); zones.zone(0,16,2);
    zones.note(2,61,.12,1.1); zones.note(3,62,.11,1.1); zones.note(15,63,.1,1.1);
    zones.zone(.25,1,1);
    zones.cc(.35,16,120,0);
    const Result resize({zones.clip});
    check("mpe_chase_zone_resize_and_scoped_panic",
          resize.keys[61].on>=0 && resize.keys[62].on<0 && resize.keys[63].on<0);

    Timeline overlap;
    overlap.zone(0,1,6);
    overlap.zone(.1,16,12); // leaves only two members below
    overlap.zone(.2,16,1);  // released channels stay ordinary
    const Result reduced({overlap.clip});
    check("mpe_chase_overlapping_zones_remain_reduced",reduced.members[1]==2 && reduced.members[16]==1);

    Timeline ordinary;
    ordinary.cc(0,1,99,0); ordinary.cc(0,1,98,6); ordinary.cc(0,1,6,3); // NRPN
    ordinary.cc(.01,1,64,127);
    ordinary.note(2,62,.12,.34);
    ordinary.note(2,60,.08,1.4); ordinary.note(2,60,.25,1.6);
    const Result plain({ordinary.clip});
    check("mpe_chase_nrpn_keeps_ordinary_fifo_and_local_pedal",
          plain.valid && plain.keys[60].count==2 && plain.keys[62].on<0);

    Timeline ended, later;
    ended.clip.duration = .25;
    ended.zone(0,1,1); ended.gesture(.05,2,16000,127,0); ended.note(2,58,.1,.2);
    later.note(2,65,.3,1.4);
    const Result clean({ended.clip,later.clip});
    check("mpe_chase_ended_clip_clears_member_expression",clean.keys[58].on<0 && clean.keys[65].on>=0
          && clean.keys[65].finger.wheel==8192 && clean.keys[65].finger.pressure==0 && clean.keys[65].finger.slide==64);

    Timeline dense;
    dense.zone(0,1,1); dense.cc(.01,1,64,127);
    for (int i=0;i<72;++i)
    {
        const double t = .05+.005*i;
        dense.gesture(t,2,8500+i,42,87);
        dense.note(2,20+i,t+.001,t+.003);
    }
    const Result limit({dense.clip});
    check("mpe_chase_bounded_release_snapshots",limit.valid && limit.wheelMessages<=33
          && limit.keys[20].on>=0 && limit.keys[91].on>=0 && limit.keys[91].finger.wheel==8571);

    bool retired = true, selection = true, mix = true;
    for (int manager : {1,16})
    {
        const int member = manager == 1 ? 3 : 14;
        Timeline resize;
        resize.zone(0,manager,2);
        resize.range(.1,member,12);
        resize.zone(.2,manager,1);
        retired = retired && checkRange(resize,member,2,2);
        resize.range(.3,member,5);
        retired = retired && checkRange(resize,member,5,7);

        Timeline resetZone;
        resetZone.zone(0,manager,2);
        resetZone.range(.1,member,12);
        resetZone.range(.12,8,3);
        resetZone.cc(.2,manager,121,0);
        resetZone.cc(.25,member,6,4);
        selection = selection && checkRange(resetZone,member,12,12) && checkRange(resetZone,8,3,7);

        Timeline controls;
        controls.zone(0,manager,2);
        controls.cc(.1,manager,7,83);
        controls.cc(.1,manager,74,91);
        controls.cc(.1,member,7,0);
        controls.cc(.1,member,39,57);
        controls.cc(.1,member,74,115);
        controls.cc(.1,8,7,55);
        controls.cc(.1,8,74,40);
        controls.cc(.2,8,121,0);
        controls.cc(.2,member,121,0);
        controls.cc(.3,manager,121,0);
        controls.zone(.4,manager,1);
        const Result local({controls.clip},.25), global({controls.clip},.35), retiredMix({controls.clip});
        const auto master = static_cast<size_t>(manager), finger = static_cast<size_t>(member);
        mix = mix && local.volume[master]==83 && local.volume[finger]==0 && local.member[master].slide==91
            && local.member[finger].slide==64 && global.volume[master]==83 && global.volume[finger]==0
            && global.member[master].slide==64 && global.volume[8]==55 && global.member[8].slide==40
            && global.fineVolume[finger]==57 && retiredMix.volume[master]==83
            && retiredMix.volume[finger]==-1 && retiredMix.fineVolume[finger]==-1;
    }
    check("mpe_chase_retired_member_range",retired);
    check("mpe_chase_manager_reset_clears_member_selector",selection);
    check("mpe_chase_reset_preserves_volume_until_reassignment",mix);
}
}
