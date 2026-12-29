#include "MIDIManager.h"
#include <algorithm>
#include <array>
#include <iterator>
#if JUCE_WINDOWS
 #include <windows.h>
 #include <cfgmgr32.h>
 #include <initguid.h>
 #include <devpkey.h>
#endif

namespace
{
// Some drivers announce the port before it can accept an open. Retry only
// while the endpoint is visible, and never poll absent hardware.
constexpr int maxOpenAttempts = 6;
constexpr int retryIntervalMs = 500;

#if JUCE_WINDOWS
// WinMM may report exactly the same endpoint list after a quick replug.
// Match the interface supplied by JUCE to a specific PnP device. Never
// reopen unrelated inputs on an unqualified system-wide device change.
class InputArrivalWatch
{
public:
    InputArrivalWatch(const juce::String& id, juce::AsyncUpdater& owner) : updater(owner)
    {
        CM_NOTIFY_FILTER filter {};
        filter.cbSize = sizeof(filter);
        filter.FilterType = CM_NOTIFY_FILTER_TYPE_DEVICEINSTANCE;
        auto& instance = filter.u.DeviceInstance.InstanceId;
        ULONG bytes = sizeof(instance);
        DEVPROPTYPE type = 0;
        HCMNOTIFICATION handle = nullptr;
        if (CM_Get_Device_Interface_PropertyW(id.toWideCharPointer(), &DEVPKEY_Device_InstanceId,
                &type, reinterpret_cast<PBYTE>(instance), &bytes, 0) == CR_SUCCESS
            && type == DEVPROP_TYPE_STRING && instance[0] != 0
            && CM_Register_Notification(&filter, this, notify, &handle) == CR_SUCCESS)
            registration = handle;
    }

    ~InputArrivalWatch()
    {
        // Wait for the system callback before releasing its context.
        if (registration != nullptr) CM_Unregister_Notification(registration);
    }

    bool hasRestarted() const { return restarted.load(); }
    bool consumeRestart() { return restarted.exchange(false); }

private:
    static DWORD CALLBACK notify(HCMNOTIFICATION, PVOID context, CM_NOTIFY_ACTION action,
                                 PCM_NOTIFY_EVENT_DATA, DWORD)
    {
        if (action == CM_NOTIFY_ACTION_DEVICEINSTANCESTARTED)
        {
            auto& watch = *static_cast<InputArrivalWatch*>(context);
            watch.restarted.store(true);
            watch.updater.triggerAsyncUpdate();
        }
        return ERROR_SUCCESS;
    }

    juce::AsyncUpdater& updater;
    std::atomic<bool> restarted { false };
    HCMNOTIFICATION registration = nullptr;
};
#endif

template <typename Input>
struct RequestedInput
{
    juce::String name, identifier;
    std::unique_ptr<Input> input;
    int attempts = 0;
    double retryAfterMs = 0.0;
    bool pinIdentifier = false;
};

// WinMM assigns "Kit", "Kit-2", ... and renumbers surviving siblings when
// one is removed. Once siblings have been seen, never let one replace another
// solely because it inherited the old display name.
static bool numberedSibling(const juce::String& numbered, const juce::String& base)
{
    if (!numbered.startsWith(base) || numbered[base.length()] != '-') return false;
    const auto suffix = numbered.substring(base.length() + 1);
    return suffix.containsOnly("0123456789") && suffix.getIntValue() >= 2;
}

template <typename Request, typename Close, typename Open>
bool reconcileInput(Request& request, const juce::Array<juce::MidiDeviceInfo>& available,
                    double nowMs, bool restarted, Close close, Open open)
{
    const juce::MidiDeviceInfo* candidate = nullptr;
    const juce::MidiDeviceInfo* exact = nullptr;
    int matches = 0;
    for (const auto& device : available)
    {
        if (device.name != request.name)
        {
            if (numberedSibling(device.name, request.name) || numberedSibling(request.name, device.name)
                || (request.identifier.isNotEmpty() && device.identifier == request.identifier))
                request.pinIdentifier = true;
            continue;
        }
        ++matches;
        candidate = &device;
        if (device.identifier == request.identifier && request.identifier.isNotEmpty()) exact = &device;
    }
    if (matches > 1) request.pinIdentifier = true;
    if (exact) candidate = exact;
    else if (matches != 1 || (request.pinIdentifier && request.identifier.isNotEmpty())) candidate = nullptr;

    if (!restarted && request.input && exact) return false;
    if (request.input)
    {
        close();
        request.attempts = 0;
    }
    if (!candidate)
    {
        request.attempts = 0;
        return false;
    }

    if (request.identifier != candidate->identifier || restarted)
        request.attempts = 0;
    if (request.attempts >= maxOpenAttempts) return false;
    // Opening another track or receiving a device-list notification must
    // not spend all the attempts before a slow driver is ready.
    if (request.attempts > 0 && nowMs < request.retryAfterMs) return true;

    request.identifier = candidate->identifier;
    ++request.attempts;
    request.input = open(request.identifier);
    if (request.input)
    {
        request.attempts = 0;
        return false;
    }
    request.retryAfterMs = nowMs + retryIntervalMs;
    return request.attempts < maxOpenAttempts;
}
}

// A JUCE input delivers a serial stream. Keep its cleanup state with that
// stream, never in a shared channel-wide panic across all controllers.
struct MIDIManager::HeldInput
{
    struct Channel
    {
        // Bound pathological streams of repeated Note On with no releases.
        // One partial Note Off must not hide a second overlapping strike.
        std::array<juce::uint8, 128> heldCounts {};
        bool sustain = false, sostenuto = false;
    };
    std::array<Channel, 16> channels {};

    void observe(const juce::MidiMessage& message)
    {
        if (message.getRawDataSize() != 3 || message.getChannel() == 0) return;
        auto& channel = channels[static_cast<size_t>(message.getChannel() - 1)];
        if (message.isNoteOnOrOff())
        {
            if (!juce::isPositiveAndBelow(message.getNoteNumber(), 128)) return;
            auto& count = channel.heldCounts[static_cast<size_t>(message.getNoteNumber())];
            if (message.isNoteOn())
            {
                if (count < 16) ++count;
            }
            else if (count > 0) --count;
        }
        else if (message.isAllNotesOff() || message.isAllSoundOff())
            channel.heldCounts.fill(0);
        else if (message.isController())
        {
            switch (message.getControllerNumber())
            {
                case 64: channel.sustain = message.getControllerValue() >= 64; break;
                case 66: channel.sostenuto = message.getControllerValue() >= 64; break;
                case 121: channel.sustain = channel.sostenuto = false; break;
            }
        }
    }

    void release(const juce::String& name, const MIDIMessageCallback& send)
    {
        if (!send) return;
        for (int index = 0; index < 16; ++index)
        {
            auto& channel = channels[static_cast<size_t>(index)];
            const int number = index + 1;
            if (channel.sustain) send(name, number, juce::MidiMessage::controllerEvent(number, 64, 0));
            if (channel.sostenuto) send(name, number, juce::MidiMessage::controllerEvent(number, 66, 0));
            for (int key = 0; key < 128; ++key)
                for (int count = channel.heldCounts[static_cast<size_t>(key)]; count > 0; --count)
                    send(name, number, juce::MidiMessage::noteOff(number, key));
            channel = {};
        }
    }
};

struct MIDIManager::DeviceInfo : RequestedInput<juce::MidiInput>
{
    std::shared_ptr<HeldInput> held;
#if JUCE_WINDOWS
    std::unique_ptr<InputArrivalWatch> watch;
#endif
};

MIDIManager::MIDIManager(bool enableHardware) : hardwareEnabled(enableHardware)
{
    juce::Logger::writeToLog("MIDIManager: Initializing...");
}

MIDIManager::~MIDIManager()
{
    closeAllDevices();
}

juce::StringArray MIDIManager::getAvailableDevices() const
{
    juce::StringArray deviceNames;
    if (hardwareEnabled)
        for (const auto& device : juce::MidiInput::getAvailableDevices())
            deviceNames.add(device.name);
    return deviceNames;
}

bool MIDIManager::openDevice(const juce::String& deviceName)
{
    if (!hardwareEnabled || deviceName.isEmpty()) return false;
    const juce::ScopedLock sl(lock);
    if (!deviceChanges)
        deviceChanges = std::make_unique<juce::MidiDeviceListConnection>(
            juce::MidiDeviceListConnection::make([this] { refreshDevices(); }));

    auto found = std::find_if(devices.begin(), devices.end(),
        [&](const auto& device) { return device.name == deviceName; });
    if (found == devices.end())
    {
        devices.emplace_back().name = deviceName;
        found = std::prev(devices.end());
    }
    // A fresh request after a completed retry window can try again.
    if (found->attempts >= maxOpenAttempts
        && juce::Time::getMillisecondCounterHiRes() >= found->retryAfterMs) found->attempts = 0;
    refreshDevices();
    return found->input != nullptr;
}

void MIDIManager::retireInput(DeviceInfo& device)
{
    // Stop drains an in-flight callback before reading its held state.
    device.input->stop();
#if JUCE_WINDOWS
    device.watch.reset();
#endif
    device.input.reset();
    rebuildDeviceRoutes();
    if (device.held) device.held->release(device.name, releaseCallback);
    device.held.reset();
}

void MIDIManager::refreshDevices()
{
    const juce::ScopedLock sl(lock);
    if (!hardwareEnabled || devices.empty()) return;
    const auto available = juce::MidiInput::getAvailableDevices();
    bool retry = false;
    for (auto& device : devices)
    {
        auto* previous = device.input.get();
        bool restarted = false;
#if JUCE_WINDOWS
        restarted = device.watch && device.watch->consumeRestart();
#endif
        const auto priorAttempts = device.attempts;
        retry |= reconcileInput(device, available, juce::Time::getMillisecondCounterHiRes(), restarted, [&]
        {
            retireInput(device);
            previous = nullptr;
            juce::Logger::writeToLog("MIDIManager: Disconnected input: " + device.name);
        }, [&](const auto& identifier)
        {
            return juce::MidiInput::openDevice(identifier, this);
        });
        if (!previous && device.input)
        {
            device.held = std::make_shared<HeldInput>();
            // A driver can deliver a note synchronously at start.
            rebuildDeviceRoutes();
            device.input->start();
#if JUCE_WINDOWS
            // Keep the PnP query out of the recording start transaction.
            triggerAsyncUpdate();
#endif
            juce::Logger::writeToLog("MIDIManager: Opened device: " + device.name);
        }
        else if (!device.input && priorAttempts != device.attempts && (device.attempts == 1 || device.attempts == maxOpenAttempts))
            juce::Logger::writeToLog("MIDIManager: Failed to open device: " + device.name
                + " (attempt " + juce::String(device.attempts) + ")");
    }
    if (!retry) stopTimer();
    else if (!isTimerRunning()) startTimer(retryIntervalMs);
}

void MIDIManager::handleAsyncUpdate()
{
#if JUCE_WINDOWS
    const juce::ScopedLock sl(lock);
    if (!hardwareEnabled || devices.empty()) return;
    bool restarted = false;
    for (auto& device : devices)
    {
        if (device.input && !device.watch)
            device.watch = std::make_unique<InputArrivalWatch>(
                device.identifier, static_cast<juce::AsyncUpdater&>(*this));
        if (device.watch && device.watch->hasRestarted()) restarted = true;
    }
    if (restarted) refreshDevices();
#endif
}

void MIDIManager::timerCallback()
{
    refreshDevices();
}

void MIDIManager::closeDevice(const juce::String& deviceName)
{
    const juce::ScopedLock sl(lock);
    const auto found = std::find_if(devices.begin(), devices.end(),
        [&](const auto& device) { return device.name == deviceName; });
    if (found == devices.end()) return;
    if (found->input) retireInput(*found);
    devices.erase(found);
    rebuildDeviceRoutes();
    if (devices.empty())
    {
        stopTimer();
        deviceChanges.reset();
    }
    juce::Logger::writeToLog("MIDIManager: Closed device: " + deviceName);
}

void MIDIManager::closeAllDevices()
{
    const juce::ScopedLock sl(lock);
    stopTimer();
    deviceChanges.reset();
    for (auto& device : devices)
        if (device.input) device.input->stop();
    devices.clear();
    cancelPendingUpdate();
    rebuildDeviceRoutes();
    juce::Logger::writeToLog("MIDIManager: Closed all devices");
}

juce::StringArray MIDIManager::getOpenDevices() const
{
    const juce::ScopedLock sl(lock);
    juce::StringArray openDevices;
    for (const auto& device : devices)
        if (device.input) openDevices.add(device.name);
    return openDevices;
}

void MIDIManager::setMessageCallback(MIDIMessageCallback callback, MIDIMessageCallback release)
{
    releaseCallback = std::move(release);
    auto published = callback ? std::make_shared<MIDIMessageCallback>(std::move(callback)) : nullptr;
    std::atomic_store_explicit(&messageCallback, std::move(published), std::memory_order_release);
}

void MIDIManager::handleIncomingMidiMessage(juce::MidiInput* source, const juce::MidiMessage& message)
{
    auto callback = std::atomic_load_explicit(&messageCallback, std::memory_order_acquire);
    if (callback == nullptr || !(*callback)) return;

    const auto routes = std::atomic_load_explicit(&deviceRoutes, std::memory_order_acquire);
    for (const auto& route : *routes)
        if (route.input == source)
        {
            route.held->observe(message);
            (*callback)(route.name, message.getChannel(), message);
            return;
        }
    // A retired or unknown source must never leak into an omni input.
}

void MIDIManager::rebuildDeviceRoutes()
{
    std::vector<DeviceRoute> routes;
    routes.reserve(devices.size());
    for (const auto& device : devices)
        if (device.input) routes.push_back({ device.input.get(), device.name, device.held });

    std::atomic_store_explicit(
        &deviceRoutes,
        std::make_shared<const std::vector<DeviceRoute>>(std::move(routes)),
        std::memory_order_release);
}

bool MIDIManager::runInputReconnectRegression(MIDIMessageCallback onReconnected)
{
    MIDIManager offline(false);
    int messages = 0;
    offline.setMessageCallback([&](const auto&, int, const auto&) { ++messages; });
    offline.handleIncomingMidiMessage(nullptr, juce::MidiMessage::noteOn(10, 38, 0.7f));
    if (messages != 0 || offline.openDevice("Kit") || !offline.getAvailableDevices().isEmpty()
        || offline.deviceChanges || offline.isTimerRunning()) return false;

    RequestedInput<int> kit;
    kit.name = "TD-17";
    int opens = 0, closes = 0;
    bool busy = false;
    double nowMs = 0;
    const auto update = [&](const juce::Array<juce::MidiDeviceInfo>& available, double elapsedMs = retryIntervalMs,
                            bool restarted = false)
    {
        nowMs += elapsedMs;
        return reconcileInput(kit, available, nowMs, restarted, [&] { ++closes; kit.input.reset(); },
            [&](const juce::String&) -> std::unique_ptr<int>
            {
                ++opens;
                if (busy) return {};
                return std::make_unique<int>(opens);
            });
    };
    using Port = juce::MidiDeviceInfo;
    const juce::Array<Port> original { Port { kit.name, "usb-a" } };
    if (update({}) || kit.input || opens != 0) return false;
    if (update(original) || !kit.input || *kit.input != 1) return false;
    if (update({ Port { "Keys", "usb-b" }, Port { kit.name, "usb-a" } }) || opens != 1 || closes != 0) return false;
    if (update({}) || kit.input || closes != 1) return false;
    busy = true;
    if (!update(original) || kit.input) return false;
    for (int i = 0; i < 10; ++i)
        if (!update(original, 20) || opens != 2) return false;
    busy = false;
    if (update(original, retryIntervalMs - 200) || !kit.input || *kit.input != 3) return false;
    if (onReconnected)
    {
        onReconnected(kit.name, 10, juce::MidiMessage::noteOn(10, 38, static_cast<juce::uint8>(90)));
        onReconnected(kit.name, 10, juce::MidiMessage::noteOff(10, 38));
    }
    if (update({ Port { kit.name, "usb-c" } }) || kit.identifier != "usb-c" || closes != 2 || opens != 4) return false;
    if (update({ Port { kit.name, "usb-a" }, Port { kit.name, "usb-b" } }) || kit.input || closes != 3) return false;
    // Once the name has been ambiguous, only the original ID can return.
    if (update(original) || kit.input) return false;
    const juce::Array<Port> pinned { Port { kit.name, "usb-c" } };
    busy = true;
    for (int attempt = 1; attempt <= maxOpenAttempts + 1; ++attempt)
        if (update(pinned) != (attempt < maxOpenAttempts)) return false;
    if (kit.input || opens != 4 + maxOpenAttempts) return false;
    busy = false;
    if (update({}) || update(pinned) || !kit.input) return false;
    // A rapid same-identifier restart has no intervening empty JUCE list.
    const auto previous = *kit.input;
    if (update(pinned, 0, true) || !kit.input || *kit.input == previous || closes != 4) return false;

    kit = {};
    kit.name = "TD-17";
    if (update({ Port { kit.name, "usb-a" }, Port { "TD-17-2", "usb-b" } }) || !kit.input) return false;
    if (update({ Port { kit.name, "usb-b" } }) || kit.input) return false;
    if (update(original) || !kit.input) return false;

    HeldInput held;
    held.observe(juce::MidiMessage::noteOn(10, 38, 0.8f));
    held.observe(juce::MidiMessage::noteOn(10, 38, 0.7f));
    held.observe(juce::MidiMessage::noteOff(10, 38));
    held.observe(juce::MidiMessage::noteOn(10, 42, 0.8f));
    held.observe(juce::MidiMessage::noteOff(10, 42));
    held.observe(juce::MidiMessage::controllerEvent(10, 64, 127));
    held.observe(juce::MidiMessage::controllerEvent(10, 66, 127));
    int releases = 0, sustain = 0, sostenuto = 0, noteOff = 0;
    const auto receive = [&](const juce::String& name, int channel, const juce::MidiMessage& message)
    {
        ++releases;
        if (name != kit.name || channel != 10) return;
        if (message.isSustainPedalOff()) ++sustain;
        if (message.isSostenutoPedalOff()) ++sostenuto;
        if (message.isNoteOff() && message.getNoteNumber() == 38) ++noteOff;
    };
    held.release(kit.name, receive);
    held.release(kit.name, receive);
    return releases == 3 && sustain == 1 && sostenuto == 1 && noteOff == 1;
}
