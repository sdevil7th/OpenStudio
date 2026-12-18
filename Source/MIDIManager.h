#pragma once

#include <JuceHeader.h>
#include <atomic>
#include <memory>
#include <vector>
#include <functional>

/**
 * MIDIManager handles MIDI device enumeration and input routing.
 * Implements MidiInputCallback to receive MIDI messages from devices.
 */
class MIDIManager : public juce::MidiInputCallback, private juce::Timer, private juce::AsyncUpdater
{
public:
    // Callback type for MIDI messages: (deviceName, channel, message)
    using MIDIMessageCallback = std::function<void(const juce::String&, int, const juce::MidiMessage&)>;
    
    explicit MIDIManager(bool enableHardware = true);
    ~MIDIManager() override;
    
    // Device enumeration
    juce::StringArray getAvailableDevices() const;
    
    // Device changes, opens and closes run on the JUCE message thread.
    bool openDevice(const juce::String& deviceName);
    void closeDevice(const juce::String& deviceName);
    void closeAllDevices();
    
    // Get list of currently open devices
    juce::StringArray getOpenDevices() const;
    
    // Set callback for MIDI messages
    void setMessageCallback(MIDIMessageCallback callback, MIDIMessageCallback releaseCallback = {});
    
    // MidiInputCallback implementation
    void handleIncomingMidiMessage(juce::MidiInput* source, const juce::MidiMessage& message) override;

    static bool runInputReconnectRegression(MIDIMessageCallback onReconnected = {});
    
private:
    struct DeviceInfo;
    struct HeldInput;

    struct DeviceRoute
    {
        juce::MidiInput* input = nullptr;
        juce::String name;
        std::shared_ptr<HeldInput> held;
    };

    const bool hardwareEnabled;
    std::vector<DeviceInfo> devices;
    std::unique_ptr<juce::MidiDeviceListConnection> deviceChanges;
    std::shared_ptr<MIDIMessageCallback> messageCallback;
    MIDIMessageCallback releaseCallback;
    std::shared_ptr<const std::vector<DeviceRoute>> deviceRoutes {
        std::make_shared<const std::vector<DeviceRoute>>()
    };
    juce::CriticalSection lock;

    void refreshDevices();
    void retireInput(DeviceInfo&);
    void handleAsyncUpdate() override;
    void timerCallback() override;
    void rebuildDeviceRoutes();

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(MIDIManager)
};
