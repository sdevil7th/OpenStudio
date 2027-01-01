// Compare routed MIDI bytes against direct commands to an independent bank.
// No sound device, JUCE host, MIDI hardware or filesystem is involved.
#include "../../Source/StudioPerformance.h"
#include "../../Source/StudioMidiRouting.h"
#include <cstdlib>
#include <iostream>
#include <memory>

namespace
{
using StudioPerformance::Bank;

void require(bool ok, const char* label)
{
    if (!ok) { std::cerr << label << '\n'; std::exit(EXIT_FAILURE); }
}

struct Compare
{
    Bank routed, reference;
    StudioMidiRouting<Bank> midi {routed};
    explicit Compare(int model)
    {
        StudioPerformance::Settings settings;
        settings.model = model;
        settings.release = 40;
        routed.configure(48000,settings);
        reference.configure(48000,settings);
    }
    unsigned cc(int ch, int id, int value) { return midi.message(176|ch,id,value); }
    unsigned rpn(int ch, int parameter, int value)
    {
        cc(ch,101,0); cc(ch,100,parameter);
        return cc(ch,6,value);
    }
    void wheel(int ch, int delta) { midi.message(224|ch,(delta+8192)&127,(delta+8192)>>7); }
    void on(int ch, int key)
    {
        midi.message(144|ch,key,97);
        reference.noteOn(ch,key,97);
    }
    void off(int ch, int key)
    {
        midi.message(128|ch,key,0);
        reference.noteOff(ch,key);
    }
    void check(const char* label, bool expectSound=true, int frames=3072)
    {
        float peak = 0;
        while (frames > 0)
        {
            float actual[127] {}, expected[127] {};
            const int n = std::min(frames,127);
            routed.render(actual,n);
            reference.render(expected,n);
            for (int i=0; i<n; ++i)
            {
                require(std::isfinite(actual[i]) && actual[i] == expected[i],label);
                peak = std::max(peak,std::abs(actual[i]));
            }
            frames -= n;
        }
        require(routed.active() == reference.active() && (peak > .00001f) == expectSound,label);
    }
};

void portableFile(Compare& test, int manager)
{
    auto& bank = test.reference;
    const int finger = manager == 0 ? 1 : 14;
    test.rpn(manager,6,15);
    test.cc(manager,101,127); test.cc(manager,100,127); // portable zoneSetup
    test.cc(manager,6,0); // null selection, not a zone removal
    test.wheel(manager,8191); test.wheel(finger,-2048);
    test.midi.message(208|finger,96,0);
    test.cc(finger,74,32);
    test.on(finger,69);
    bank.bend(finger,2);
    bank.gesture(finger,69,-12,96/127.f,-.25f);
    test.check("Manager +2 and pre-note member -12, pressure and colour");

    test.wheel(finger,8191);
    bank.gesture(finger,69,48,96/127.f,-.25f);
    test.check("Full +50 without clipping to member range");
    test.cc(manager,64,127); test.cc(finger,64,0);
    bank.control(finger,64,127);
    test.off(finger,69);
    test.wheel(finger,-4096);
    test.on(finger,71);
    bank.gesture(finger,71,-24,0,0);
    test.wheel(manager,-8192);
    bank.bend(finger,-2);
    test.cc(manager,11,80);
    bank.control(finger,11,80);
    test.check("Manager moves both voices, old member freezes under pedal");

    test.cc(finger,121,0);
    bank.gesture(finger,71,0,0,0);
    test.check("Member reset preserves manager wheel, expression and pedal");
    test.cc(manager,64,0);
    bank.control(finger,64,0);
    test.check("Only the old voice damped");
    require(test.routed.active()==1,"Wrong key after releasing pedal");
    test.cc(manager,121,0); bank.control(finger,121,0);
    test.check("Reset manager while holding a member");
    test.cc(manager,120,0); bank.control(finger,120,0);
    test.check("Zone all sound off",false);

    test.on(finger,60);
    require(test.midi.message(144|finger,62,97) == (1u << finger),"Missed implicit release");
    bank.noteOff(finger,60); bank.noteOn(finger,62,97);
    test.midi.message(144|finger,60,0); // late old key release
    test.check("Late key-up cannot release the replacement note");
    test.cc(finger,123,0);
    bank.control(finger,123,0);
    test.check("Member release on panic");
    require(test.routed.active()==0,"Stuck note after panic");
}

void zones(Compare& test)
{
    auto& bank = test.reference;
    test.rpn(0,6,2); test.rpn(15,6,2);
    test.rpn(1,0,12); test.cc(1,38,50);
    test.rpn(0,0,3);
    test.wheel(0,8191); test.wheel(1,8191); test.wheel(2,-2048);
    test.wheel(15,-8192); test.wheel(14,4096); test.wheel(6,8191);
    for (int i : {1,2,6,14}) test.on(i,55+i);
    bank.bend(1,3); bank.gesture(1,56,12.5f,0,0);
    bank.bend(2,3); bank.gesture(2,57,-12,0,0);
    bank.bend(6,2);
    bank.bend(14,-2); bank.gesture(14,69,48.f*4096/8191,0,0);
    test.check("Two zones, independent RPN ranges and an unzoned channel");
    test.cc(1,96,0); test.cc(1,97,0);
    test.cc(1,99,0); test.cc(1,98,0); test.cc(1,6,18); // NRPN
    test.rpn(0,6,16); // out of range
    test.cc(0,120,0); bank.control(1,120,0); bank.control(2,120,0);
    test.check("Manager panic is local to its zone");
    test.cc(15,6,0); // RPN 6 is still selected on the upper manager
    bank.control(14,120,0);
    test.check("Zone removal does not interrupt ordinary MIDI");
    test.rpn(6,0,9); test.cc(6,96,0); bank.bend(6,901*.01f);
    test.check("Normal MIDI RPN sensitivity, increment and ignored NRPN");
    test.rpn(0,6,15); bank.control(6,120,0);
    test.check("A newly acquired channel retires its ordinary notes",false);
    test.rpn(15,6,12); // lower zone shrinks to two members
    test.on(3,63); test.wheel(15,8191); bank.bend(3,2);
    test.check("Upper zone expansion claims only its member channels");
}

void resetControllers(Compare& test, int manager)
{
    auto& bank = test.reference;
    const int member = manager == 0 ? 1 : 14;
    // Ordinary MIDI retains the channel mix and sound controls. Compare
    // against individual commands, not another pass through CC121.
    test.cc(member,7,0);
    test.cc(member,74,113);
    test.cc(member,11,0);
    test.cc(member,1,97);
    test.wheel(member,8191);
    test.cc(member,121,0);
    bank.control(member,7,0);
    bank.control(member,74,113);
    test.on(member,64);
    test.check("Controller reset unmuted ordinary MIDI",false);
    test.cc(member,7,41);
    bank.control(member,7,41);
    test.check("Controller reset lost ordinary brightness or retained expression");

    // A channel changing ownership must start clean even if it was muted.
    test.rpn(manager,6,1);
    bank.control(member,120,0);
    bank.control(member,7,127);
    bank.control(member,74,64);
    test.on(member,64);
    test.check("Member inherited a retired channel's controls");
    test.cc(manager,7,81);
    test.cc(member,7,65);
    test.cc(manager,74,87);
    test.cc(member,74,110);
    test.cc(member,11,0);
    test.wheel(member,8191);
    test.cc(member,121,0);
    bank.control(member,7,(81*65+63)/127);
    bank.control(member,74,87);
    test.check("Local reset lost zone volume or manager brightness");
    test.cc(manager,11,0);
    test.wheel(manager,8191);
    test.cc(member,74,106);
    test.cc(manager,121,0);
    bank.control(member,74,64);
    test.check("Manager reset lost combined volume or retained a gesture");
    test.cc(manager,7,115);
    bank.control(member,7,(115*65+63)/127);
    test.check("Manager reset lost the member's volume");
    test.cc(member,7,43);
    bank.control(member,7,(115*43+63)/127);
    test.check("Member reset lost the manager's volume");
    test.cc(manager,74,108);
    test.rpn(manager,6,0);
    bank.control(member,120,0);
    bank.control(member,7,127);
    test.on(member,64);
    test.check("Ordinary MIDI inherited a retired zone's volume or brightness");
}
}

int main()
{
    for (int model : {1,4,7,8,9,12,13,15})
        for (int manager : {0,15})
            portableFile(*std::make_unique<Compare>(model),manager);
    zones(*std::make_unique<Compare>(4));
    for (int manager : {0,15})
    {
        auto kit = std::make_unique<Compare>(14);
        const int member = manager == 0 ? 1 : 14;
        kit->rpn(manager,6,2);
        kit->cc(member,4,38);
        kit->cc(manager,4,89);
        kit->reference.control(member,4,89);
        kit->on(member,46);
        kit->check("The most closed pedal should control the hat");
        kit->cc(member,121,0);
        kit->check("Member reset lost the manager pedal");
        kit->cc(member,4,38);
        kit->cc(manager,4,0);
        kit->reference.control(member,4,38);
        kit->check("Opening the manager lost the member pedal");
        kit->cc(member,121,0);
        kit->reference.control(member,4,0);
        kit->check("Member pedal did not reset");
        kit->cc(manager,4,127);
        kit->reference.control(member,4,127);
        kit->check("Pedal choke was not routed");
    }
    for (int manager : {0,15}) resetControllers(*std::make_unique<Compare>(4),manager);
    for (int cc : {124,125,126,127})
    {
        auto mode = std::make_unique<Compare>(13);
        mode->rpn(0,6,2);
        mode->on(1,60);
        mode->on(2,67);
        mode->on(7,75);
        require(mode->cc(0,cc,0) == 7u, "Implicit all notes off omitted a member");
        require(mode->cc(7,cc,0) == 128u, "Implicit all notes off missed an ordinary channel");
        std::array<float,2048> block;
        mode->routed.render(block.data(),2048);
        require(!mode->routed.active(), "Mode change left sounding keys");
    }
    return 0;
}
