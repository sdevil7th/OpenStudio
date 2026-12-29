#if defined(__APPLE__)
 #include <CoreFoundation/CoreFoundation.h>
 #include <sys/stat.h>
#endif
#include "PluginAutomationDelivery.h"
#include "CLAPPluginFormat.h"
#include "ProcessorSafety.h"
#include "PluginParameterCapture.h"
#include <atomic>
#include <climits>
#include <cmath>
#include <cstring>
#include <limits>
#include <map>
#include <set>
#include <thread>
#include <stdexcept>

#ifdef _WIN32
  #ifndef NOMINMAX
    #define NOMINMAX
  #endif
  #include <windows.h>
  using LibHandle = HMODULE;
  static LibHandle loadLib(const juce::String& path, juce::String& errorMessage)
  {
      auto handle = LoadLibraryW(path.toWideCharPointer());
      if (handle == nullptr)
      {
          const auto errorCode = GetLastError();
          wchar_t systemMessage[512] {};
          const auto messageLength = FormatMessageW(FORMAT_MESSAGE_FROM_SYSTEM | FORMAT_MESSAGE_IGNORE_INSERTS,
                                                     nullptr,
                                                     errorCode,
                                                     0,
                                                     systemMessage,
                                                     static_cast<DWORD>(std::size(systemMessage)),
                                                     nullptr);
          errorMessage = messageLength > 0
              ? juce::String(systemMessage).trim()
              : "Windows error " + juce::String(static_cast<juce::int64>(errorCode));
      }
      return handle;
  }
  static void* getSymbol(LibHandle h, const char* name) { return (void*)GetProcAddress(h, name); }
  static void freeLib(LibHandle h) { FreeLibrary(h); }
#else
  #include <dlfcn.h>
  using LibHandle = void*;
  static LibHandle loadLib(const juce::String& path, juce::String& errorMessage)
  {
      dlerror();
      auto handle = dlopen(path.toRawUTF8(), RTLD_LOCAL | RTLD_LAZY);
      if (handle == nullptr)
      {
          if (const auto* error = dlerror())
              errorMessage = juce::String::fromUTF8(error);
      }
      return handle;
  }
  static void* getSymbol(LibHandle h, const char* name) { return dlsym(h, name); }
  static void freeLib(LibHandle h) { dlclose(h); }
#endif

static void logClapDiagnostic(const juce::String& message)
{
    juce::Logger::writeToLog("[CLAP] " + message);
}

// CLAP's entry.init receives the bundle path on macOS. Only the dynamic
// loader needs its executable. Keep the outer path for catalog and recall.
static juce::File clapBinaryFile(const juce::File& module)
{
   #if JUCE_MAC
    if (module.isDirectory())
    {
        if (!module.hasFileExtension("clap")) return {};
        const auto contents = module.getChildFile("Contents");
        const auto binaries = contents.getChildFile("MacOS");
        const auto plist = contents.getChildFile("Info.plist");
        struct stat info {};
        if (contents.isSymbolicLink() || binaries.isSymbolicLink()
            || ::lstat(plist.getFullPathName().toRawUTF8(), &info) != 0 || !S_ISREG(info.st_mode)
            || info.st_size <= 0 || info.st_size > 1024 * 1024) return {};

        // Read metadata without loading executable code or caching CFBundle
        // objects in the parent. Accept both XML and binary property lists.
        juce::FileInputStream input(plist);
        juce::MemoryBlock data;
        if (!input.openedOk() || input.readIntoMemoryBlock(data, info.st_size) != static_cast<size_t>(info.st_size))
            return {};
        auto bytes = CFDataCreateWithBytesNoCopy(nullptr, static_cast<const UInt8*>(data.getData()),
                                                 static_cast<CFIndex>(data.getSize()), kCFAllocatorNull);
        if (!bytes) return {};
        const juce::ScopeGuard releaseBytes{[&] { CFRelease(bytes); }};
        auto properties = CFPropertyListCreateWithData(nullptr, bytes, kCFPropertyListImmutable, nullptr, nullptr);
        if (!properties) return {};
        const juce::ScopeGuard releaseProperties{[&] { CFRelease(properties); }};
        if (CFGetTypeID(properties) != CFDictionaryGetTypeID()) return {};
        const auto entry = CFDictionaryGetValue(static_cast<CFDictionaryRef>(properties), CFSTR("CFBundleExecutable"));
        if (!entry || CFGetTypeID(entry) != CFStringGetTypeID()) return {};
        const auto name = static_cast<CFStringRef>(entry);
        UInt8 buffer[1024];
        CFIndex used = 0;
        const auto length = CFStringGetLength(name);
        if (length < 1 || CFStringGetBytes(name, CFRangeMake(0, length), kCFStringEncodingUTF8, 0, false,
                                         buffer, sizeof(buffer), &used) != length
            || std::memchr(buffer, 0, static_cast<size_t>(used))) return {};
        const auto leaf = juce::String::fromUTF8(reinterpret_cast<const char*>(buffer), static_cast<int>(used));
        if (leaf == "." || leaf == ".." || leaf.containsAnyOf("/\\:")) return {};
        const auto executable = binaries.getChildFile(leaf);
        if (executable.getParentDirectory() != binaries
            || ::lstat(executable.getFullPathName().toRawUTF8(), &info) != 0 || !S_ISREG(info.st_mode)) return {};
        return executable;
    }
   #endif
    return module.existsAsFile() ? module : juce::File();
}

static juce::Time clapModificationTime(const juce::File& module, const juce::File& binary)
{
    if (module == binary) return module.getLastModificationTime();
    return juce::jmax(module.getLastModificationTime(), binary.getLastModificationTime(),
                      module.getChildFile("Contents/Info.plist").getLastModificationTime());
}

static juce::String getMissingClapPluginCallbacks(const clap_plugin_t* plugin)
{
    if (plugin == nullptr)
        return "plugin";

    juce::StringArray missing;
    if (plugin->desc == nullptr)             missing.add("desc");
    if (plugin->init == nullptr)             missing.add("init");
    if (plugin->destroy == nullptr)          missing.add("destroy");
    if (plugin->activate == nullptr)         missing.add("activate");
    if (plugin->deactivate == nullptr)       missing.add("deactivate");
    if (plugin->start_processing == nullptr) missing.add("start_processing");
    if (plugin->stop_processing == nullptr)  missing.add("stop_processing");
    if (plugin->reset == nullptr)            missing.add("reset");
    if (plugin->process == nullptr)          missing.add("process");
    if (plugin->get_extension == nullptr)    missing.add("get_extension");
    if (plugin->on_main_thread == nullptr)   missing.add("on_main_thread");
    return missing.joinIntoString(", ");
}

static juce::String getMissingClapGuiCallbacks(const clap_plugin_gui_t* gui)
{
    if (gui == nullptr)
        return {};

    juce::StringArray missing;
    if (gui->is_api_supported == nullptr) missing.add("is_api_supported");
    if (gui->create == nullptr)           missing.add("create");
    if (gui->destroy == nullptr)          missing.add("destroy");
    if (gui->get_size == nullptr)         missing.add("get_size");
    if (gui->set_size == nullptr)         missing.add("set_size");
    if (gui->set_parent == nullptr)       missing.add("set_parent");
    if (gui->show == nullptr)             missing.add("show");
    return missing.joinIntoString(", ");
}

static void populateClapDescription(juce::PluginDescription& result,
                                    const clap_plugin_descriptor_t& clapDescriptor,
                                    const juce::File& moduleFile,
                                    const juce::File& binaryFile,
                                    bool hasSharedContainer)
{
    result.name = juce::String::fromUTF8(clapDescriptor.name ? clapDescriptor.name : "Unknown");
    result.manufacturerName = juce::String::fromUTF8(clapDescriptor.vendor ? clapDescriptor.vendor : "Unknown");
    result.descriptiveName = juce::String::fromUTF8(clapDescriptor.description ? clapDescriptor.description : "");
    result.version = clapDescriptor.version ? clapDescriptor.version : "";
    result.pluginFormatName = "CLAP";
    result.fileOrIdentifier = moduleFile.getFullPathName();
    result.uniqueId = juce::String(clapDescriptor.id ? clapDescriptor.id : "").hashCode();
    result.category = "";
    result.isInstrument = false;
    result.hasSharedContainer = hasSharedContainer;
    result.lastFileModTime = clapModificationTime(moduleFile, binaryFile);
    result.lastInfoUpdateTime = juce::Time::getCurrentTime();

    if (clapDescriptor.features == nullptr)
        return;

    juce::StringArray features;
    for (int i = 0; clapDescriptor.features[i] != nullptr; ++i)
        features.add(clapDescriptor.features[i]);

    result.isInstrument = features.contains(CLAP_PLUGIN_FEATURE_INSTRUMENT);

    if (result.isInstrument)
        result.category = "Instrument";
    else if (features.contains(CLAP_PLUGIN_FEATURE_AUDIO_EFFECT))
        result.category = "Effect";
    else if (features.contains(CLAP_PLUGIN_FEATURE_ANALYZER))
        result.category = "Analyzer";
}

static bool updateClapChannelMetadata(const clap_plugin_t& plugin,
                                      juce::PluginDescription& description)
{
    const auto* audioPorts = static_cast<const clap_plugin_audio_ports_t*>(
        plugin.get_extension(&plugin, CLAP_EXT_AUDIO_PORTS));

    if (audioPorts == nullptr || audioPorts->count == nullptr || audioPorts->get == nullptr)
        return false;

    const auto countChannels = [&plugin, audioPorts](bool isInput)
    {
        uint64_t totalChannels = 0;
        const auto numPorts = audioPorts->count(&plugin, isInput);

        for (uint32_t i = 0; i < numPorts; ++i)
        {
            clap_audio_port_info_t portInfo {};
            if (audioPorts->get(&plugin, i, isInput, &portInfo))
                totalChannels += portInfo.channel_count;
        }

        return static_cast<int>(juce::jmin(
            totalChannels,
            static_cast<uint64_t>((std::numeric_limits<int>::max)())));
    };

    description.numInputChannels = countChannels(true);
    description.numOutputChannels = countChannels(false);
    return true;
}

//==============================================================================
// Minimal CLAP host implementation required by the CLAP API
//==============================================================================

// Each plugin owns its callback poll and registered CLAP timers. Registration,
// dispatch and retirement stay on the main thread for the module's lifetime.
class CLAPHostContext final : private juce::MultiTimer
{
public:
    clap_host_t host {};
    const clap_plugin_t* plugin = nullptr; // Main-thread lifecycle only.
    std::atomic<bool> flushRequested { false }, callbackRequested { false }, restartRequested { false };
    std::atomic<bool> tailChanged { false }, latencyChanged { false };
    std::atomic<uint32_t> rescanFlags { 0 };
    // CLAP declares clear() main-thread-only. Coalesce requests until the
    // callback try-lock succeeds; clearing references does not restart DSP.
    std::map<clap_id, uint32_t> pendingClears;
    std::function<void(uint32_t, bool)> poll;

    CLAPHostContext()
    {
        host.clap_version = CLAP_VERSION;
        host.host_data = this;
        host.name = "OpenStudio";
        host.vendor = "OpenStudio";
        host.url = "";
        host.version = "1.0.0";
        host.request_restart = [](const clap_host_t* h) { context(h).restartRequested.store(true); };
        host.request_process = [](const clap_host_t* h) { context(h).flushRequested.store(true); };
        host.request_callback = [](const clap_host_t* h) { context(h).callbackRequested.store(true); };
        host.get_extension = [](const clap_host_t*, const char* id) -> const void*
        {
            static const clap_host_params_t parameters {
                [](const clap_host_t* h, clap_param_rescan_flags flags) { context(h).rescanFlags.fetch_or(flags); },
                [](const clap_host_t* h, clap_id id, clap_param_clear_flags flags) {
                    if (flags & (CLAP_PARAM_CLEAR_ALL | CLAP_PARAM_CLEAR_AUTOMATIONS))
                        context(h).pendingClears[id] |= flags;
                },
                [](const clap_host_t* h) { context(h).flushRequested.store(true); }
            };
            static const clap_host_timer_support_t timers {
                [](const clap_host_t* h, uint32_t period, clap_id* timerId) {
                    return context(h).registerTimer(period, timerId);
                },
                [](const clap_host_t* h, clap_id timerId) {
                    return context(h).unregisterTimer(timerId);
                }
            };
            static const clap_host_note_ports_t notes {
                [](const clap_host_t*) -> uint32_t { return CLAP_NOTE_DIALECT_MIDI | CLAP_NOTE_DIALECT_MIDI_MPE; },
                [](const clap_host_t* h, uint32_t flags) {
                    if (flags & CLAP_NOTE_PORTS_RESCAN_ALL) context(h).restartRequested.store(true);
                }
            };
            static const clap_host_tail_t tail {
                [](const clap_host_t* h) { context(h).tailChanged.store(true, std::memory_order_release); }
            };
            static const clap_host_latency_t latency {
                [](const clap_host_t* h) { context(h).latencyChanged.store(true, std::memory_order_release); }
            };
            // Embedded editors keep their plugin-reported size. Fixed-size
            // editors still require the GUI callbacks to be advertised.
            static const clap_host_gui_t gui {
                [](const clap_host_t*) {},
                [](const clap_host_t*, uint32_t, uint32_t) { return false; },
                [](const clap_host_t*) { return false; },
                [](const clap_host_t*) { return false; },
                [](const clap_host_t*, bool) {}
            };
            if (id != nullptr && std::strcmp(id, CLAP_EXT_PARAMS) == 0) return &parameters;
            if (id != nullptr && std::strcmp(id, CLAP_EXT_TIMER_SUPPORT) == 0) return &timers;
            if (id != nullptr && std::strcmp(id, CLAP_EXT_GUI) == 0) return &gui;
            if (id != nullptr && std::strcmp(id, CLAP_EXT_NOTE_PORTS) == 0) return &notes;
            if (id != nullptr && std::strcmp(id, CLAP_EXT_TAIL) == 0) return &tail;
            if (id != nullptr && std::strcmp(id, CLAP_EXT_LATENCY) == 0) return &latency;
            return nullptr;
        };
        startTimer(0, 30);
    }
    ~CLAPHostContext() override { stop(); }
    void stop()
    {
        stopTimer(0);
        for (const auto timerId : registeredTimers) stopTimer(static_cast<int>(timerId));
        // The plugin may unregister its timers during destroy() after dispatch
        // has stopped. Keep the IDs valid until that lifecycle callback returns.
        retired = true;
        plugin = nullptr;
        poll = {};
    }
private:
    int nextTimerId = 1;
    bool retired = false;
    std::set<clap_id> registeredTimers;
    static CLAPHostContext& context(const clap_host_t* h) { return *static_cast<CLAPHostContext*>(h->host_data); }
    bool registerTimer(uint32_t milliseconds, clap_id* id)
    {
        if (retired || id == nullptr || milliseconds == 0
            || milliseconds > static_cast<uint32_t>((std::numeric_limits<int>::max)())
            || nextTimerId == (std::numeric_limits<int>::max)()
            || !juce::MessageManager::getInstance()->isThisTheMessageThread()) return false;
        *id = static_cast<clap_id>(nextTimerId++);
        registeredTimers.insert(*id);
        startTimer(static_cast<int>(*id), static_cast<int>(milliseconds));
        return true;
    }
    bool unregisterTimer(clap_id id)
    {
        if (!juce::MessageManager::getInstance()->isThisTheMessageThread()
            || registeredTimers.erase(id) == 0) return false;
        stopTimer(static_cast<int>(id));
        return true;
    }
    void timerCallback(int id) override
    {
        if (id == 0)
        {
            if (plugin && callbackRequested.exchange(false)) plugin->on_main_thread(plugin);
            if (poll) poll(rescanFlags.exchange(0), restartRequested.exchange(false));
        }
        else if (plugin != nullptr)
        {
            const auto* timerSupport = static_cast<const clap_plugin_timer_support_t*>(
                plugin->get_extension(plugin, CLAP_EXT_TIMER_SUPPORT));
            if (timerSupport != nullptr && timerSupport->on_timer != nullptr)
                timerSupport->on_timer(plugin, static_cast<clap_id>(id));
        }
    }
};

//==============================================================================
// CLAP Plugin Instance — wraps a clap_plugin_t as a juce::AudioProcessor
//==============================================================================

// Forward declaration for editor
class CLAPPluginInstance;

//==============================================================================
// CLAP GUI Editor — wraps the CLAP GUI extension in a JUCE AudioProcessorEditor
//==============================================================================

class CLAPEditorComponent : public juce::AudioProcessorEditor
{
public:
    CLAPEditorComponent(juce::AudioProcessor& proc, const clap_plugin_t* plugin,
                         const clap_plugin_gui_t* gui)
        : AudioProcessorEditor(proc), clapPlugin(plugin), guiExt(gui)
    {
        setOpaque(true);
        setSize(800, 600); // Default; will be adjusted after create

        // Try to create GUI
        if (guiExt && clapPlugin)
        {
#ifdef _WIN32
            const char* apiStr = CLAP_WINDOW_API_WIN32;
#elif __APPLE__
            const char* apiStr = CLAP_WINDOW_API_COCOA;
#else
            const char* apiStr = CLAP_WINDOW_API_X11;
#endif
            if (guiExt->is_api_supported(clapPlugin, apiStr, false))
                guiCreated = guiExt->create(clapPlugin, apiStr, false);
        }
    }

    ~CLAPEditorComponent() override
    {
        if (guiCreated && guiExt && clapPlugin)
        {
            if (guiExt->hide != nullptr)
                guiExt->hide(clapPlugin);
            guiExt->destroy(clapPlugin);
        }
    }

    bool wasCreated() const { return guiCreated; }

    void parentHierarchyChanged() override
    {
        if (!guiCreated || !guiExt || !clapPlugin || parentSet)
            return;

        auto* peer = getPeer();
        if (!peer)
            return;

        void* nativeHandle = peer->getNativeHandle();
        if (!nativeHandle)
            return;

        clap_window_t window{};
#ifdef _WIN32
        window.api = CLAP_WINDOW_API_WIN32;
        window.win32 = nativeHandle;
#elif __APPLE__
        window.api = CLAP_WINDOW_API_COCOA;
        window.cocoa = nativeHandle;
#else
        window.api = CLAP_WINDOW_API_X11;
        window.x11 = (unsigned long)(uintptr_t)nativeHandle;
#endif
        if (!guiExt->set_parent(clapPlugin, &window))
            return;

        // Query preferred size
        uint32_t w = 0, h = 0;
        if (guiExt->get_size(clapPlugin, &w, &h) && w > 0 && h > 0)
            setSize(static_cast<int>(w), static_cast<int>(h));

        if (!guiExt->show(clapPlugin))
            logClapDiagnostic("Plugin GUI could not be shown: " + getAudioProcessor()->getName());
        parentSet = true;
    }

    void resized() override
    {
        if (guiCreated && guiExt && clapPlugin)
        {
            uint32_t w = static_cast<uint32_t>(getWidth());
            uint32_t h = static_cast<uint32_t>(getHeight());
            guiExt->set_size(clapPlugin, w, h);
        }
    }

    void paint(juce::Graphics& g) override
    {
        g.fillAll(juce::Colours::black);
    }

private:
    const clap_plugin_t* clapPlugin = nullptr;
    const clap_plugin_gui_t* guiExt = nullptr;
    bool guiCreated = false;
    bool parentSet = false;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(CLAPEditorComponent)
};

//==============================================================================
// CLAP Parameter — wraps a single CLAP parameter as a juce::AudioProcessorParameter
//==============================================================================

struct CLAPAutomationInputQueue
{
    static constexpr size_t capacity = 8192;
    std::array<clap_event_param_value_t, capacity> events {};
    size_t size = 0;
};

class CLAPParameter : public juce::AudioPluginInstance::HostedParameter
{
public:
    CLAPParameter(const clap_plugin_t* plugin, const clap_plugin_params_t* paramsExt,
                   clap_id paramId, const juce::String& paramName,
                   double minVal, double maxVal, double defaultVal, uint32_t flagsIn, void* cookieIn, CLAPAutomationInputQueue* automationIn = nullptr)
        : clapPlugin(plugin), paramsExtension(paramsExt)
        , id(paramId), parameterName(paramName)
        , rangeMin(minVal), rangeMax(maxVal), defaultValue(defaultVal), flags(flagsIn), cookie(cookieIn), automation(automationIn)
    {
        double initial = defaultVal;
        if (paramsExtension->get_value) paramsExtension->get_value(clapPlugin, id, &initial);
        currentValue.store(juce::jlimit(rangeMin, rangeMax, initial));
    }

    float getValue() const override
    {
        if (rangeMax <= rangeMin) return 0.0f;
        return static_cast<float>((currentValue.load(std::memory_order_acquire) - rangeMin) / (rangeMax - rangeMin));
    }

    void setValue(float newValue) override
    {
        if (!available || !std::isfinite(newValue) || (flags & CLAP_PARAM_IS_READONLY)) return;
        auto native = rangeMin + static_cast<double>(juce::jlimit(0.0f, 1.0f, newValue)) * (rangeMax - rangeMin);
        if (isDiscrete()) native = std::round(native);
        native = juce::jlimit(rangeMin, rangeMax, native);
        currentValue.store(native, std::memory_order_release);
        pendingValue.store(native, std::memory_order_relaxed);
        pending.store(true, std::memory_order_release);
    }

    bool supportsSampleAccurateAutomation() const noexcept override { return automation != nullptr; }
    bool queueValueAtSampleOffset(float value, int offset) noexcept override
    {
        if (!automation || !isAutomatable() || offset < 0 || !std::isfinite(value) || automation->size >= automation->events.size()) return false;
        auto native = rangeMin + static_cast<double>(juce::jlimit(0.0f, 1.0f, value)) * (rangeMax - rangeMin);
        if (isDiscrete()) native = std::round(native);
        currentValue.store(native, std::memory_order_release);
        auto& event = automation->events[automation->size++]; event = {};
        event.header.size = sizeof(event); event.header.time = static_cast<uint32_t>(offset);
        event.header.type = CLAP_EVENT_PARAM_VALUE; event.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
        event.param_id = id; event.cookie = cookie; event.value = native;
        event.note_id = -1; event.port_index = -1; event.channel = -1; event.key = -1;
        automationQueued = true;
        return true;
    }
    void finishAutomationBlock() noexcept { automationQueued = false; }

    float getDefaultValue() const override
    {
        if (rangeMax <= rangeMin) return 0.0f;
        return static_cast<float>((defaultValue - rangeMin) / (rangeMax - rangeMin));
    }

    juce::String getName(int maximumStringLength) const override
    {
        return parameterName.substring(0, maximumStringLength);
    }

    juce::String getLabel() const override { return {}; }
    bool isAutomatable() const override { return available && rangeMax > rangeMin && (flags & CLAP_PARAM_IS_AUTOMATABLE) && !(flags & CLAP_PARAM_IS_READONLY); }
    bool isDiscrete() const override { return (flags & CLAP_PARAM_IS_STEPPED) != 0; }
    bool isBoolean() const override { return isDiscrete() && rangeMin == 0 && rangeMax == 1; }
    int getNumSteps() const override
    {
        return isDiscrete() ? static_cast<int>(juce::jlimit(2.0, static_cast<double>(std::numeric_limits<int>::max()),
            std::round(rangeMax - rangeMin) + 1.0)) : getDefaultNumParameterSteps();
    }
    juce::String getText(float value, int length) const override
    {
        double native = rangeMin + juce::jlimit(0.0f, 1.0f, value) * (rangeMax - rangeMin);
        if (isDiscrete()) native = std::round(native);
        char text[256] {};
        if (paramsExtension->value_to_text && paramsExtension->value_to_text(clapPlugin, id, native, text, sizeof(text)))
            return juce::String::fromUTF8(text, static_cast<int>(sizeof(text))).substring(0, length);
        return juce::String(native, 3).substring(0, length);
    }

    juce::String getParameterID() const override
    {
        return juce::String(static_cast<int64_t>(id));
    }

    float getValueForText(const juce::String& text) const override
    {
        double val = text.getDoubleValue();
        if (paramsExtension->text_to_value) paramsExtension->text_to_value(clapPlugin, id, text.toRawUTF8(), &val);
        if (rangeMax <= rangeMin) return 0.0f;
        return juce::jlimit(0.0f, 1.0f, static_cast<float>((val - rangeMin) / (rangeMax - rangeMin)));
    }

    clap_id getClapId() const { return id; }
    double getNativeMinimum() const { return rangeMin; }
    double getNativeMaximum() const { return rangeMax; }
    uint64_t getReferenceGeneration() const { return referenceGeneration.load(std::memory_order_acquire); }
    void discardPendingEvents()
    {
        pending.store(false, std::memory_order_release);
        automationQueued = false;
        publishGesture(false);
    }
    void clearReferences()
    {
        discardPendingEvents();
        referenceGeneration.fetch_add(1, std::memory_order_release);
    }
    void updateInfo(const clap_param_info_t& info)
    {
        parameterName = juce::String::fromUTF8(info.name);
        rangeMin = info.min_value; rangeMax = info.max_value; defaultValue = info.default_value;
        flags = info.flags; cookie = info.cookie; available = true;
        double value = defaultValue;
        if (paramsExtension->get_value) paramsExtension->get_value(clapPlugin, id, &value);
        restoreNativeValue(value);
    }
    void retire()
    {
        publishGesture(false);
        available = false;
        pending.store(false, std::memory_order_release);
    }
    bool takePendingValue(clap_event_param_value_t& event)
    {
        if (!pending.exchange(false, std::memory_order_acq_rel) || !available || automationQueued) return false;
        event = {};
        event.header.size = sizeof(event);
        event.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
        event.header.type = CLAP_EVENT_PARAM_VALUE;
        event.param_id = id;
        event.cookie = cookie;
        event.note_id = -1; event.port_index = -1; event.channel = -1; event.key = -1;
        event.value = pendingValue.load(std::memory_order_acquire);
        return true;
    }
    void publishNativeValue(double value, bool record)
    {
        if (!std::isfinite(value)) return;
        currentValue.store(juce::jlimit(rangeMin, rangeMax, value), std::memory_order_release);
        if (record && isAutomatable()) sendValueChangedMessageToListeners(getValue());
    }
    void restoreNativeValue(double value)
    {
        pending.store(false, std::memory_order_release);
        publishNativeValue(value, false);
    }
    void publishGesture(bool begin)
    {
        if (!isAutomatable()) return;
        if (begin && !gesture.exchange(true)) beginChangeGesture();
        else if (!begin && gesture.exchange(false)) endChangeGesture();
    }

private:
    const clap_plugin_t* clapPlugin;
    const clap_plugin_params_t* paramsExtension;
    clap_id id;
    juce::String parameterName;
    double rangeMin, rangeMax, defaultValue;
    uint32_t flags = 0;
    bool available = true; // Changed only while the processor callback lock is held.
    void* cookie = nullptr;
    std::atomic<double> currentValue { 0 }, pendingValue { 0 };
    std::atomic<bool> pending { false }, gesture { false };
    std::atomic<uint64_t> referenceGeneration { 0 };
    CLAPAutomationInputQueue* automation = nullptr;
    bool automationQueued = false;
};

//==============================================================================
// CLAP Plugin Instance — wraps a clap_plugin_t as a juce::AudioProcessor
//==============================================================================

class CLAPPluginInstance : public juce::AudioPluginInstance
{
public:
    #include "CLAPPortSupport.inc"
    CLAPPluginInstance(LibHandle lib, const clap_plugin_t* plugin,
                       juce::PluginDescription description, std::unique_ptr<CLAPHostContext>& context)
        : juce::AudioPluginInstance(createBuses(plugin))
        , libHandle(lib)
        , clapPlugin(plugin)
        , pluginDescription(std::move(description))
        , hostContext(context.get())
    {
        if (clapPlugin)
        {
            declaredLayout = getBusesLayout();
            scanNotePorts();
            // Discover parameters
            const auto* candidateParams = static_cast<const clap_plugin_params_t*>(
                clapPlugin->get_extension(clapPlugin, CLAP_EXT_PARAMS));
            if (candidateParams != nullptr && candidateParams->count != nullptr
                                           && candidateParams->get_info != nullptr)
            {
                paramsExt = candidateParams;
                uint32_t paramCount = juce::jmin(uint32_t(65536), paramsExt->count(clapPlugin));
                for (uint32_t i = 0; i < paramCount; ++i)
                {
                    clap_param_info_t info{};
                    if (paramsExt->get_info(clapPlugin, i, &info))
                    {
                        if (!std::isfinite(info.min_value) || !std::isfinite(info.max_value)
                            || !std::isfinite(info.default_value) || info.max_value < info.min_value)
                            continue;
                        auto param = std::make_unique<CLAPParameter>(clapPlugin, paramsExt,
                                                                      info.id, juce::String::fromUTF8(info.name),
                                                                      info.min_value, info.max_value,
                                                                      info.default_value, info.flags, info.cookie, &automationInput);
                        clapParams.add(param.get());
                        parametersById.emplace(info.id, param.get());
                        addHostedParameter(std::move(param));
                    }
                }
            }

            inContext.midiEvents.reserve(maxMidiEvents);
            inContext.sysexEvents.reserve(maxMidiEvents);
            inContext.parameterEvents.reserve(static_cast<size_t>(clapParams.size()) + CLAPAutomationInputQueue::capacity);
            inContext.headers.reserve(maxMidiEvents + static_cast<size_t>(clapParams.size()) + CLAPAutomationInputQueue::capacity);

            // Check for GUI support
            const auto* candidateGui = static_cast<const clap_plugin_gui_t*>(
                clapPlugin->get_extension(clapPlugin, CLAP_EXT_GUI));
            const auto missingGuiCallbacks = getMissingClapGuiCallbacks(candidateGui);
            if (candidateGui != nullptr && missingGuiCallbacks.isEmpty())
            {
                guiExt = candidateGui;
            }
            else if (candidateGui != nullptr)
            {
                logClapDiagnostic("Ignoring incomplete GUI extension for '"
                                  + pluginDescription.name + "'; missing: "
                                  + missingGuiCallbacks);
            }
        }
        hostContext->poll = [this](uint32_t flags, bool restart)
        {
            const juce::ScopedTryLock guard(getCallbackLock());
            if (!guard.isLocked() || isNonRealtime())
            {
                hostContext->rescanFlags.fetch_or(flags);
                if (restart) hostContext->restartRequested.store(true);
                return;
            }
            if (!hostContext->pendingClears.empty())
            {
                for (const auto& [id, clearFlags] : hostContext->pendingClears)
                    if (const auto found = parametersById.find(id); found != parametersById.end())
                    {
                        found->second->clearReferences();
                        size_t remaining = 0;
                        for (size_t i = 0; i < automationInput.size; ++i)
                            if (automationInput.events[i].param_id != id)
                                automationInput.events[remaining++] = automationInput.events[i];
                        automationInput.size = remaining;
                        auto* cleared = new juce::DynamicObject();
                        cleared->setProperty("index", found->second->getParameterIndex());
                        cleared->setProperty("flags", static_cast<juce::int64>(clearFlags));
                        parameterClears.add(juce::var(cleared));
                    }
                hostContext->pendingClears.clear();
                updateHostDisplay(juce::AudioProcessorListener::ChangeDetails().withParameterInfoChanged(true));
            }
            if (restart || (flags & CLAP_PARAM_RESCAN_ALL))
            {
                const bool resume = activated;
                const auto sampleRate = currentSampleRate;
                const auto blockSize = currentBlockSize;
                releaseResources();
                if (flags & CLAP_PARAM_RESCAN_ALL) rescanParameters(true);
                if (resume) {
                    try { prepareToPlay(sampleRate, blockSize); }
                    catch (const std::exception& error) {
                        restartFailed.store(true, std::memory_order_release);
                        logClapDiagnostic("Restart rejected for " + pluginDescription.name + ": " + juce::String(error.what()));
                    }
                }
            }
            else if (flags & CLAP_PARAM_RESCAN_INFO) rescanParameters(false);
            if (flags & CLAP_PARAM_RESCAN_TEXT)
                updateHostDisplay(juce::AudioProcessorListener::ChangeDetails().withParameterInfoChanged(true));
            if ((flags & CLAP_PARAM_RESCAN_VALUES) && paramsExt && paramsExt->get_value)
                for (auto* parameter : clapParams)
                {
                    double value = 0;
                    if (paramsExt->get_value(clapPlugin, parameter->getClapId(), &value))
                        parameter->publishNativeValue(value, false);
                }
            if (!activated) flushParameterRequests();
            if (hostContext->latencyChanged.exchange(false) && activated) refreshReportedLatency();
            if (hostContext->tailChanged.exchange(false)) {
                refreshReportedTail();
                updateHostDisplay(juce::AudioProcessorListener::ChangeDetails().withNonParameterStateChanged(true));
            }
        };
        // Transfer only after every throwing initialization step. On failure
        // the factory still owns the host through plugin->destroy().
        ownedHostContext = std::move(context);
    }

    ~CLAPPluginInstance() override
    {
        hostContext->stop();
        // CLAP spec requires deactivate before destroy. If releaseResources()
        // wasn't called (e.g., unexpected destruction path), do it now.
        if (clapPlugin && activated)
            releaseResources();
        for (auto* parameter : clapParams) parameter->publishGesture(false);

        if (clapPlugin)
        {
            clapPlugin->destroy(clapPlugin);
            clapPlugin = nullptr;
        }
        if (libHandle)
        {
            // Find entry and deinit
            auto* entryFn = (const clap_plugin_entry_t*)getSymbol(libHandle, "clap_entry");
            if (entryFn != nullptr && entryFn->deinit != nullptr)
                entryFn->deinit();
            freeLib(libHandle);
            libHandle = nullptr;
        }
    }

    // --- AudioPluginInstance overrides ---

    void fillInPluginDescription(juce::PluginDescription& desc) const override
    {
        desc = pluginDescription;
    }

    const juce::String getName() const override { return pluginDescription.name; }

    void prepareToPlay(double sampleRate, int samplesPerBlock) override
    {
        try { prepareProcessing(sampleRate, samplesPerBlock); }
        catch (const std::exception& error) {
            restartFailed.store(true, std::memory_order_release);
            if (isNonRealtime()) throw;
            // Device changes and insertion have no exception-return contract.
            // Keep the processor faulted for the existing processing boundary,
            // rather than unwinding through a device callback/control bridge.
            logClapDiagnostic("Preparation rejected for " + pluginDescription.name + ": " + juce::String(error.what()));
        }
    }

    void prepareProcessing(double sampleRate, int samplesPerBlock)
    {
        if (!clapPlugin) return;
        if (activated) releaseResources();
        if (!std::isfinite(sampleRate) || sampleRate <= 0 || samplesPerBlock <= 0)
            throw std::runtime_error("Invalid CLAP processing configuration");
        scanNotePorts();
        prepareAudioPorts(samplesPerBlock);
        if (const auto* render = static_cast<const clap_plugin_render_t*>(clapPlugin->get_extension(clapPlugin, CLAP_EXT_RENDER))) {
            if (isNonRealtime() && render->has_hard_realtime_requirement && render->has_hard_realtime_requirement(clapPlugin))
                throw std::runtime_error("CLAP plugin requires realtime processing; offline render is unavailable");
            if (!render->set || !render->set(clapPlugin, isNonRealtime() ? CLAP_RENDER_OFFLINE : CLAP_RENDER_REALTIME))
                throw std::runtime_error("CLAP plugin rejected the requested render mode");
        }

        if (!clapPlugin->activate(clapPlugin,
                                  sampleRate,
                                  1,
                                  static_cast<uint32_t>(samplesPerBlock)))
        {
            throw std::runtime_error("CLAP activation failed");
        }

        if (!clapPlugin->start_processing(clapPlugin))
        {
            clapPlugin->deactivate(clapPlugin);
            throw std::runtime_error("CLAP processing startup failed");
        }

        currentSampleRate = sampleRate;
        currentBlockSize = samplesPerBlock;
        activated = true;
        restartFailed.store(false, std::memory_order_release);
        hostContext->latencyChanged.store(false);
        refreshReportedLatency();
        refreshReportedTail();
    }

    void releaseResources() override
    {
        if (!clapPlugin || !activated) return;
        clapPlugin->stop_processing(clapPlugin);
        clapPlugin->deactivate(clapPlugin);
        activated = false;
        automationInput.size = 0;
        for (auto* parameter : clapParams) parameter->finishAutomationBlock();
        for (auto* parameter : clapParams) parameter->publishGesture(false);
    }

    void processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midiMessages) override
    {
        if (restartFailed.load(std::memory_order_acquire)) throw std::runtime_error("CLAP restart failed; reload the plugin");
        if (!clapPlugin || !activated)
            return;
        const int numSamples = buffer.getNumSamples();
        const int numCh = buffer.getNumChannels();
        if (numSamples == 0) return;
        if (numSamples > currentBlockSize) throw std::runtime_error("CLAP block exceeds prepared capacity");
        generatedMidi.clear(); outputBytes = 0; outputOverflow = false;
        if (resetPending.exchange(false, std::memory_order_acq_rel)) {
            if (clapPlugin->reset) clapPlugin->reset(clapPlugin);
            if (producesMidi()) appendOutputPanic();
        }
        flushParameterRequests();
        for (int channel = 0; channel < getTotalNumInputChannels(); ++channel) {
            if (channel < numCh) inputAudio.copyFrom(channel, 0, buffer, channel, 0, numSamples);
            else inputAudio.clear(channel, 0, numSamples);
        }
        outputAudio.clear(0, numSamples);
        // The plugin writes through prepared raw pointers. JUCE cannot observe
        // those writes and otherwise copyFrom can treat a full block as silent.
        outputAudio.setNotClear();
        for (auto& port : inputPorts) port.constant_mask = 0;
        for (auto& port : outputPorts) port.constant_mask = 0;

        clap_process_t process{};
        process.steady_time = -1;
        process.frames_count = (uint32_t)numSamples;
        process.audio_inputs = inputPorts.data();
        process.audio_outputs = outputPorts.data();
        process.audio_inputs_count = static_cast<uint32_t>(inputPorts.size());
        process.audio_outputs_count = static_cast<uint32_t>(outputPorts.size());
        process.in_events = nullptr;
        process.out_events = nullptr;

        clap_event_transport_t transport {};
        transport.header.size = sizeof(clap_event_transport_t);
        transport.header.time = 0;
        transport.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
        transport.header.type = CLAP_EVENT_TRANSPORT;
        transport.header.flags = 0;

        uint32_t transportFlags = 0;

        if (auto* currentPlayHead = getPlayHead())
        {
            auto position = currentPlayHead->getPosition();
            if (position.hasValue())
            {
                auto info = *position;
                const auto toTicks = [](double value, double factor) {
                    const auto scaled = static_cast<long double>(value) * factor;
                    return std::isfinite(value) && scaled > static_cast<long double>(INT64_MIN)
                        && scaled < static_cast<long double>(INT64_MAX);
                };

                if (info.getIsPlaying())
                    transportFlags |= CLAP_TRANSPORT_IS_PLAYING;
                if (info.getIsRecording())
                    transportFlags |= CLAP_TRANSPORT_IS_RECORDING;
                if (info.getIsLooping())
                    transportFlags |= CLAP_TRANSPORT_IS_LOOP_ACTIVE;

                if (const auto value = info.getTimeInSeconds(); value.hasValue() && toTicks(*value, CLAP_SECTIME_FACTOR)) {
                    transportFlags |= CLAP_TRANSPORT_HAS_SECONDS_TIMELINE;
                    transport.song_pos_seconds = static_cast<clap_sectime>(std::llround(*value * CLAP_SECTIME_FACTOR));
                }
                if (const auto value = info.getPpqPosition(); value.hasValue() && toTicks(*value, CLAP_BEATTIME_FACTOR)) {
                    transportFlags |= CLAP_TRANSPORT_HAS_BEATS_TIMELINE;
                    transport.song_pos_beats = static_cast<clap_beattime>(std::llround(*value * CLAP_BEATTIME_FACTOR));
                }
                if (const auto value = info.getBpm(); value.hasValue() && std::isfinite(*value) && *value > 0) {
                    transportFlags |= CLAP_TRANSPORT_HAS_TEMPO; transport.tempo = *value;
                }
                if (const auto value = info.getTimeSignature(); value.hasValue() && value->numerator > 0
                    && value->denominator > 0 && value->numerator <= 65535 && value->denominator <= 65535) {
                    transportFlags |= CLAP_TRANSPORT_HAS_TIME_SIGNATURE;
                    transport.tsig_num = static_cast<uint16_t>(value->numerator);
                    transport.tsig_denom = static_cast<uint16_t>(value->denominator);
                }
                if (const auto value = info.getPpqPositionOfLastBarStart(); value.hasValue() && toTicks(*value, CLAP_BEATTIME_FACTOR))
                    transport.bar_start = static_cast<clap_beattime>(std::llround(*value * CLAP_BEATTIME_FACTOR));
                if (const auto value = info.getBarCount(); value.hasValue())
                    transport.bar_number = static_cast<int32_t>(juce::jlimit<int64_t>(INT32_MIN, INT32_MAX, *value));
                if (const auto value = info.getLoopPoints(); value.hasValue() && toTicks(value->ppqStart, CLAP_BEATTIME_FACTOR)
                    && toTicks(value->ppqEnd, CLAP_BEATTIME_FACTOR)) {
                    transport.loop_start_beats = static_cast<clap_beattime>(std::llround(value->ppqStart * CLAP_BEATTIME_FACTOR));
                    transport.loop_end_beats = static_cast<clap_beattime>(std::llround(value->ppqEnd * CLAP_BEATTIME_FACTOR));
                }
                transport.flags = transportFlags;
            }
            else
            {
                transport.flags = transportFlags;
            }
        }
        else
        {
            transport.flags = transportFlags;
        }

        process.transport = &transport;

        inContext.midiEvents.clear();
        inContext.sysexEvents.clear();
        inContext.parameterEvents.clear();
        inContext.headers.clear();
        for (auto* parameter : clapParams)
        {
            clap_event_param_value_t event {};
            if (parameter->takePendingValue(event))
            {
                inContext.parameterEvents.push_back(event);
                inContext.headers.push_back({ &inContext.parameterEvents.back().header, inContext.headers.size() });
            }
        }

        for (size_t index = 0; index < automationInput.size; ++index)
        {
            auto event = automationInput.events[index];
            event.header.time = static_cast<uint32_t>(juce::jlimit(0, juce::jmax(0, numSamples - 1), static_cast<int>(event.header.time)));
            inContext.parameterEvents.push_back(event);
            inContext.headers.push_back({ &inContext.parameterEvents.back().header, inContext.headers.size() });
        }
        automationInput.size = 0;
        for (auto* parameter : clapParams) parameter->finishAutomationBlock();

        bool inputOverflow = false;
        size_t inputBytes = 0;
        for (const auto metadata : midiMessages)
        {
            if (!acceptsMidi()) break;
            if (inContext.midiEvents.size() + inContext.sysexEvents.size() >= maxMidiEvents
                || inputBytes + static_cast<size_t>(metadata.numBytes) > maxOutputBytes)
            {
                droppedMidiEvents.fetch_add(1, std::memory_order_relaxed);
                inputOverflow = true; break;
            }
            if (metadata.samplePosition < 0 || metadata.samplePosition >= numSamples) { ++droppedMidiEvents; continue; }
            const int rawSize = metadata.numBytes;
            if (rawSize >= 2 && metadata.data[0] == 0xf0 && metadata.data[rawSize - 1] == 0xf7) {
                clap_event_midi_sysex_t event {}; event.header.size = sizeof(event);
                event.header.time = static_cast<uint32_t>(metadata.samplePosition); event.header.type = CLAP_EVENT_MIDI_SYSEX;
                event.port_index = static_cast<uint16_t>(inputNotePort); event.buffer = metadata.data;
                event.size = static_cast<uint32_t>(rawSize); inContext.sysexEvents.push_back(event);
                inContext.headers.push_back({ &inContext.sysexEvents.back().header, inContext.headers.size() });
                inputBytes += static_cast<size_t>(rawSize); continue;
            }
            if (rawSize <= 0 || rawSize > 3 || shortMidiSize(metadata.data, rawSize) != rawSize) { ++droppedMidiEvents; continue; }

            clap_event_midi_t event {};
            event.header.size = sizeof(clap_event_midi_t);
            event.header.time = static_cast<uint32_t>(juce::jlimit(0, juce::jmax(0, numSamples - 1), metadata.samplePosition));
            event.header.space_id = CLAP_CORE_EVENT_SPACE_ID;
            event.header.type = CLAP_EVENT_MIDI;
            event.header.flags = 0;
            event.port_index = static_cast<uint16_t>(inputNotePort);
            std::memset(event.data, 0, sizeof(event.data));
            std::memcpy(event.data, metadata.data, static_cast<size_t>(rawSize));

            inContext.midiEvents.push_back(event);
            inContext.headers.push_back({ &inContext.midiEvents.back().header, inContext.headers.size() });
            inputBytes += static_cast<size_t>(rawSize);
        }
        if (inputOverflow) {
            // A lost Note Off must not leave a voice latched. Retire this burst
            // and release channels instead of delivering an arbitrary prefix.
            inContext.headers.resize(inContext.parameterEvents.size());
            inContext.midiEvents.clear(); inContext.sysexEvents.clear();
            for (int channel = 0; channel < 16; ++channel) for (int cc : {64, 66, 120, 123}) {
                clap_event_midi_t event {}; event.header.size = sizeof(event); event.header.type = CLAP_EVENT_MIDI;
                event.port_index = static_cast<uint16_t>(inputNotePort); event.data[0] = static_cast<uint8_t>(0xb0 + channel);
                event.data[1] = static_cast<uint8_t>(cc); inContext.midiEvents.push_back(event);
                inContext.headers.push_back({ &inContext.midiEvents.back().header, inContext.headers.size() });
            }
        }

        clap_input_events_t inEvents{};
        std::sort(inContext.headers.begin(), inContext.headers.end(), [](const auto& a, const auto& b) {
            return a.header->time != b.header->time ? a.header->time < b.header->time : a.order < b.order;
        });
        inEvents.ctx = &inContext;
        inEvents.size = [](const clap_input_events_t* events) -> uint32_t {
            auto* ctx = static_cast<InputEventsContext*>(events->ctx);
            return static_cast<uint32_t>(ctx->headers.size());
        };
        inEvents.get = [](const clap_input_events_t* events, uint32_t index) -> const clap_event_header_t* {
            auto* ctx = static_cast<InputEventsContext*>(events->ctx);
            if (index >= ctx->headers.size())
                return nullptr;
            return ctx->headers[index].header;
        };
        process.in_events = &inEvents;

        struct OutputEventsContext
        {
            int maxSamples = 0;
            CLAPPluginInstance* owner = nullptr;
            uint32_t lastTime = 0;
        };

        OutputEventsContext outContext { numSamples, this, 0 };
        clap_output_events_t outEvents{};
        outEvents.ctx = &outContext;
        outEvents.try_push = [](const clap_output_events_t* events, const clap_event_header_t* header) -> bool {
            if (events == nullptr || header == nullptr || header->space_id != CLAP_CORE_EVENT_SPACE_ID
                || header->size < sizeof(clap_event_header_t))
                return false;

            auto* ctx = static_cast<OutputEventsContext*>(events->ctx);
            if (ctx == nullptr || ctx->owner == nullptr || header->time >= static_cast<uint32_t>(ctx->maxSamples)
                || header->time < ctx->lastTime)
                return false;

            const int sampleOffset = static_cast<int>(header->time);
            ctx->lastTime = header->time;

            switch (header->type)
            {
                case CLAP_EVENT_PARAM_VALUE:
                case CLAP_EVENT_PARAM_GESTURE_BEGIN:
                case CLAP_EVENT_PARAM_GESTURE_END:
                {
                    const ScopedPluginAutomationSampleOffset captureOffset(sampleOffset);
                    return ctx->owner->publishParameterEvent(header);
                }
                case CLAP_EVENT_MIDI:
                {
                    if (header->size < sizeof(clap_event_midi_t)) return false;
                    const auto* midi = reinterpret_cast<const clap_event_midi_t*>(header);
                    if (midi->port_index != ctx->owner->outputNotePort
                        || !(ctx->owner->outputNoteDialects & (CLAP_NOTE_DIALECT_MIDI | CLAP_NOTE_DIALECT_MIDI_MPE))) return false;
                    const int length = shortMidiSize(midi->data);
                    return length > 0 && ctx->owner->appendGeneratedMidi(midi->data, length, sampleOffset);
                }
                case CLAP_EVENT_MIDI_SYSEX:
                {
                    if (header->size < sizeof(clap_event_midi_sysex_t)) return false;
                    const auto* midi = reinterpret_cast<const clap_event_midi_sysex_t*>(header);
                    if (midi->port_index != ctx->owner->outputNotePort || !midi->buffer || midi->size < 2
                        || midi->size > maxOutputBytes - 8
                        || !(ctx->owner->outputNoteDialects & (CLAP_NOTE_DIALECT_MIDI | CLAP_NOTE_DIALECT_MIDI_MPE))
                        || midi->buffer[0] != 0xf0 || midi->buffer[midi->size - 1] != 0xf7) return false;
                    return ctx->owner->appendGeneratedMidi(midi->buffer, static_cast<int>(midi->size), sampleOffset);
                }
                case CLAP_EVENT_NOTE_ON:
                case CLAP_EVENT_NOTE_OFF:
                case CLAP_EVENT_NOTE_CHOKE:
                {
                    if (header->size < sizeof(clap_event_note_t)) return false;
                    const auto* note = reinterpret_cast<const clap_event_note_t*>(header);
                    // MIDI 1 cannot address a CLAP voice ID or native per-note
                    // expression. Reject it rather than releasing another voice.
                    if (ctx->owner->outputNotePort < 0 || !(ctx->owner->outputNoteDialects & CLAP_NOTE_DIALECT_CLAP)
                        || (note->port_index != ctx->owner->outputNotePort && note->port_index != -1)
                        || note->note_id != -1 || note->channel < -1 || note->channel > 15 || note->key < -1 || note->key > 127)
                        return false;
                    if (header->type == CLAP_EVENT_NOTE_ON) {
                        if (note->port_index < 0 || note->channel < 0 || note->key < 0 || !std::isfinite(note->velocity)
                            || note->velocity < 0 || note->velocity > 1) return false;
                        const auto message = juce::MidiMessage::noteOn(note->channel + 1, note->key,
                            static_cast<juce::uint8>(juce::jlimit(1, 127, static_cast<int>(std::round(note->velocity * 127)))));
                        return ctx->owner->appendGeneratedMidi(message.getRawData(), message.getRawDataSize(), sampleOffset);
                    }
                    if (header->type == CLAP_EVENT_NOTE_OFF && (!std::isfinite(note->velocity) || note->velocity < 0 || note->velocity > 1)) return false;
                    // MIDI 1 cannot choke one key independently of its pedal
                    // and release state. Only channel-wide choke is lossless.
                    if (header->type == CLAP_EVENT_NOTE_CHOKE && note->key >= 0) return false;
                    bool accepted = true;
                    for (int channel = 0; channel < 16; ++channel) {
                        if (note->channel >= 0 && note->channel != channel) continue;
                        if (note->key < 0) {
                            const auto message = juce::MidiMessage::controllerEvent(channel + 1,
                                header->type == CLAP_EVENT_NOTE_CHOKE ? 120 : 123, 0);
                            accepted = ctx->owner->appendGeneratedMidi(message.getRawData(), message.getRawDataSize(), sampleOffset) && accepted;
                        } else {
                            const auto velocity = header->type == CLAP_EVENT_NOTE_OFF ? note->velocity : 0.0;
                            const auto message = juce::MidiMessage::noteOff(channel + 1, note->key,
                                static_cast<juce::uint8>(std::round(velocity * 127)));
                            accepted = ctx->owner->appendGeneratedMidi(message.getRawData(), message.getRawDataSize(), sampleOffset) && accepted;
                        }
                    }
                    return accepted;
                }
                default:
                    return false;
            }
        };
        process.out_events = &outEvents;

        const auto status = clapPlugin->process(clapPlugin, &process);
        if (status == CLAP_PROCESS_ERROR) {
            buffer.clear(); midiMessages.clear(); resetPending.store(true, std::memory_order_release);
            throw std::runtime_error("CLAP process reported an error");
        }
        if (!outputPorts.empty()) {
            buffer.clear();
            for (int channel = 0; channel < juce::jmin(numCh, getTotalNumOutputChannels()); ++channel)
                buffer.copyFrom(channel, 0, outputAudio, channel, 0, numSamples);
        }
        if (producesMidi()) {
            if (outputOverflow) { appendOutputPanic(); resetPending.store(true, std::memory_order_release); ++droppedMidiEvents; }
            // An output-capable plugin owns this stream, including an empty
            // result from a MIDI filter. Never append an implicit input echo.
            midiMessages.clear();
            midiMessages.addEvents(generatedMidi, 0, numSamples, 0);
        }
    }

    double getTailLengthSeconds() const override { return reportedTailSeconds.load(std::memory_order_acquire); }

    // Only control-side lifecycle/polling calls query the plugin. Audio-thread
    // host notifications above publish flags, never enter plugin code or JUCE.
    void refreshReportedLatency()
    {
        const auto* latency = static_cast<const clap_plugin_latency_t*>(clapPlugin->get_extension(clapPlugin, CLAP_EXT_LATENCY));
        setLatencySamples(latency && latency->get ? static_cast<int>(juce::jmin(latency->get(clapPlugin), uint32_t(INT_MAX))) : 0);
    }
    void refreshReportedTail()
    {
        const auto* tail = static_cast<const clap_plugin_tail_t*>(clapPlugin->get_extension(clapPlugin, CLAP_EXT_TAIL));
        const uint32_t samples = tail && tail->get ? tail->get(clapPlugin) : 0;
        reportedTailSeconds.store(samples >= static_cast<uint32_t>(INT32_MAX)
            ? std::numeric_limits<double>::infinity() : samples / currentSampleRate, std::memory_order_release);
    }

    void rescanParameters(bool topology)
    {
        if (!paramsExt || !paramsExt->count || !paramsExt->get_info) return;
        if (topology) automationInput.size = 0;
        if (topology) for (auto* parameter : clapParams) parameter->retire();
        const auto count = juce::jmin(uint32_t(65536), paramsExt->count(clapPlugin));
        for (uint32_t index = 0; index < count; ++index)
        {
            clap_param_info_t info {};
            if (!paramsExt->get_info(clapPlugin, index, &info) || info.id == CLAP_INVALID_ID
                || !std::isfinite(info.min_value) || !std::isfinite(info.max_value)
                || !std::isfinite(info.default_value) || info.max_value < info.min_value) continue;
            if (const auto found = parametersById.find(info.id); found != parametersById.end()) found->second->updateInfo(info);
            else if (topology && clapParams.size() < 65536)
            {
                // Keep existing JUCE indices and parameter objects alive. A removed ID
                // becomes inert; new IDs append rather than retargeting old envelopes.
                auto parameter = std::make_unique<CLAPParameter>(clapPlugin, paramsExt, info.id, juce::String(info.name),
                    info.min_value, info.max_value, info.default_value, info.flags, info.cookie, &automationInput);
                clapParams.add(parameter.get()); parametersById.emplace(info.id, parameter.get());
                addHostedParameter(std::move(parameter));
            }
        }
        if (topology)
        {
            inContext.parameterEvents.reserve(static_cast<size_t>(clapParams.size()) + CLAPAutomationInputQueue::capacity);
            inContext.headers.reserve(maxMidiEvents + static_cast<size_t>(clapParams.size()) + CLAPAutomationInputQueue::capacity);
        }
        updateHostDisplay(juce::AudioProcessorListener::ChangeDetails().withParameterInfoChanged(true));
    }

    void flushParameterRequests()
    {
        if (!paramsExt || !paramsExt->flush || !hostContext->flushRequested.exchange(false)) return;
        const clap_input_events_t input { nullptr,
            [](const clap_input_events_t*) -> uint32_t { return 0; },
            [](const clap_input_events_t*, uint32_t) -> const clap_event_header_t* { return nullptr; } };
        const clap_output_events_t output { this,
            [](const clap_output_events_t* events, const clap_event_header_t* event) -> bool
            {
                if (!event || event->space_id != CLAP_CORE_EVENT_SPACE_ID || event->size < sizeof(clap_event_header_t)) return false;
                if (event->type != CLAP_EVENT_PARAM_VALUE && event->type != CLAP_EVENT_PARAM_GESTURE_BEGIN && event->type != CLAP_EVENT_PARAM_GESTURE_END) return false;
                return static_cast<CLAPPluginInstance*>(events->ctx)->publishParameterEvent(event);
            } };
        paramsExt->flush(clapPlugin, &input, &output);
    }

    bool acceptsMidi() const override { return inputNotePort >= 0; }
    bool producesMidi() const override { return outputNotePort >= 0; }

    juce::AudioProcessorEditor* createEditor() override
    {
        if (guiExt && clapPlugin)
        {
            auto editor = std::make_unique<CLAPEditorComponent>(*this, clapPlugin, guiExt);
            if (editor->wasCreated()) return editor.release();
        }
        return nullptr;
    }
    bool hasEditor() const override { return guiExt != nullptr; }

    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram(int) override {}
    const juce::String getProgramName(int) override { return {}; }
    void changeProgramName(int, const juce::String&) override {}

    void getStateInformation(juce::MemoryBlock& destData) override
    {
        destData.reset();
        const juce::ScopedLock guard(getCallbackLock());
        if (!clapPlugin) return;
        auto* stateExt = (const clap_plugin_state_t*)clapPlugin->get_extension(clapPlugin, CLAP_EXT_STATE);
        if (!stateExt || !stateExt->save) return;
        if (paramsExt && paramsExt->flush) {
            // A save can occur before the next audio block. Deliver pending
            // host knob values under the callback lock before asking for state.
            std::vector<clap_event_param_value_t> values;
            values.reserve(static_cast<size_t>(clapParams.size()));
            for (auto* parameter : clapParams) {
                clap_event_param_value_t event {};
                if (parameter->takePendingValue(event)) values.push_back(event);
            }
            if (!values.empty()) {
                const clap_input_events_t input { &values,
                    [](const clap_input_events_t* list) -> uint32_t {
                        return static_cast<uint32_t>(static_cast<const std::vector<clap_event_param_value_t>*>(list->ctx)->size());
                    },
                    [](const clap_input_events_t* list, uint32_t index) -> const clap_event_header_t* {
                        const auto& pending = *static_cast<const std::vector<clap_event_param_value_t>*>(list->ctx);
                        return index < pending.size() ? &pending[index].header : nullptr;
                    } };
                const clap_output_events_t output { this,
                    [](const clap_output_events_t* list, const clap_event_header_t* event) {
                        if (!event || event->size < sizeof(clap_event_header_t) || event->space_id != CLAP_CORE_EVENT_SPACE_ID
                            || (event->type != CLAP_EVENT_PARAM_VALUE && event->type != CLAP_EVENT_PARAM_GESTURE_BEGIN
                                && event->type != CLAP_EVENT_PARAM_GESTURE_END)) return false;
                        return static_cast<CLAPPluginInstance*>(list->ctx)->publishParameterEvent(event, false);
                    } };
                paramsExt->flush(clapPlugin, &input, &output);
            }
        }
        // Use a stream to capture state
        juce::MemoryBlock staged;
        struct StreamCtx { juce::MemoryBlock* block; bool failed = false; };
        StreamCtx ctx{ &staged };

        clap_ostream_t stream{};
        stream.ctx = &ctx;
        stream.write = [](const clap_ostream_t* s, const void* buffer, uint64_t size) -> int64_t {
            auto* c = (StreamCtx*)s->ctx;
            constexpr uint64_t maxStateBytes = 64ULL * 1024 * 1024;
            if (size > maxStateBytes || c->block->getSize() > maxStateBytes - size || (size > 0 && buffer == nullptr)) {
                c->failed = true; return -1;
            }
            c->block->append(buffer, (size_t)size);
            return (int64_t)size;
        };
        if (stateExt->save(clapPlugin, &stream) && !ctx.failed) destData.swapWith(staged);
    }

    void setStateInformation(const void* data, int sizeInBytes) override
    {
        const juce::ScopedLock guard(getCallbackLock());
        if (!clapPlugin) return;
        auto* stateExt = (const clap_plugin_state_t*)clapPlugin->get_extension(clapPlugin, CLAP_EXT_STATE);
        if (!stateExt || !stateExt->load || data == nullptr || sizeInBytes <= 0) return;

        struct StreamCtx { const void* data; int size; int pos; };
        StreamCtx ctx{ data, sizeInBytes, 0 };

        clap_istream_t stream{};
        stream.ctx = &ctx;
        stream.read = [](const clap_istream_t* s, void* buffer, uint64_t size) -> int64_t {
            auto* c = (StreamCtx*)s->ctx;
            const auto toRead = static_cast<int>(juce::jmin(size, static_cast<uint64_t>(c->size - c->pos)));
            if (toRead <= 0) return 0;
            if (!buffer) return -1;
            std::memcpy(buffer, (const char*)c->data + c->pos, (size_t)toRead);
            c->pos += toRead;
            return (int64_t)toRead;
        };
        if (stateExt->load(clapPlugin, &stream)) {
            automationInput.size = 0;
            for (auto* parameter : clapParams) {
                parameter->discardPendingEvents();
                double value = 0;
                if (paramsExt && paramsExt->get_value && paramsExt->get_value(clapPlugin, parameter->getClapId(), &value))
                    parameter->restoreNativeValue(value);
            }
            resetPending.store(true, std::memory_order_release);
            refreshReportedTail();
        }
    }

    juce::Array<juce::var> takeParameterClears()
    {
        const juce::ScopedLock guard(getCallbackLock());
        juce::Array<juce::var> result; result.swapWith(parameterClears); return result;
    }
private:
    bool publishParameterEvent(const clap_event_header_t* header, bool record = true)
    {
        if (header->type == CLAP_EVENT_PARAM_VALUE)
        {
            if (header->size < sizeof(clap_event_param_value_t)) return false;
            const auto& event = *reinterpret_cast<const clap_event_param_value_t*>(header);
            // Global track envelopes cannot represent per-note modulation.
            if (event.note_id != -1 || event.port_index != -1 || event.channel != -1 || event.key != -1)
                return true;
            if (const auto found = parametersById.find(event.param_id); found != parametersById.end())
                {
                    found->second->publishNativeValue(event.value, record && (header->flags & CLAP_EVENT_DONT_RECORD) == 0);
                    return true;
                }
        }
        else
        {
            if (header->size < sizeof(clap_event_param_gesture_t)) return false;
            const auto& event = *reinterpret_cast<const clap_event_param_gesture_t*>(header);
            if (const auto found = parametersById.find(event.param_id); found != parametersById.end())
                {
                    found->second->publishGesture(header->type == CLAP_EVENT_PARAM_GESTURE_BEGIN);
                    return true;
                }
        }
        return false;
    }
    static constexpr size_t maxMidiEvents = 4096;
    struct InputEventsContext
    {
        std::vector<clap_event_midi_t> midiEvents;
        std::vector<clap_event_midi_sysex_t> sysexEvents;
        std::vector<clap_event_param_value_t> parameterEvents;
        struct Header { const clap_event_header_t* header; size_t order; };
        std::vector<Header> headers;
    } inContext;
    CLAPAutomationInputQueue automationInput;
    std::atomic<uint64_t> droppedMidiEvents { 0 };
    LibHandle libHandle = nullptr;
    const clap_plugin_t* clapPlugin = nullptr;
    const clap_plugin_params_t* paramsExt = nullptr;
    const clap_plugin_gui_t* guiExt = nullptr;
    juce::Array<CLAPParameter*> clapParams; // Non-owning — AudioProcessor owns them via addParameter
    std::map<clap_id, CLAPParameter*> parametersById;
    juce::Array<juce::var> parameterClears;
    juce::PluginDescription pluginDescription;
    std::atomic<bool> activated { false };
    std::atomic<bool> restartFailed { false };
    double currentSampleRate = 44100.0;
    std::atomic<double> reportedTailSeconds { 0.0 };
    int currentBlockSize = 512;
    CLAPHostContext* hostContext = nullptr;
    std::unique_ptr<CLAPHostContext> ownedHostContext;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(CLAPPluginInstance)
};

//==============================================================================
// CLAPPluginFormat implementation
//==============================================================================

#include "CLAPAutomationRegression.inc"
#include "CLAPReviewRegression.inc"

void flushOpenStudioCLAPParameterEvents(juce::AudioProcessor* processor, ProcessorSafety* safety)
{
    if (auto* instance = dynamic_cast<CLAPPluginInstance*>(processor))
    {
        const juce::ScopedTryLock guard(instance->getCallbackLock());
        if (guard.isLocked() && (!safety || safety->failure.load(std::memory_order_acquire) == ProcessorSafety::Failure::none))
        {
            try { instance->flushParameterRequests(); }
            catch (...)
            {
                if (safety) safety->markFailure(ProcessorSafety::Failure::exception);
                else OpenStudioCrashDiagnostics::recordRealtimeFault(OpenStudioCrashDiagnostics::RealtimeFault::processorException);
            }
        }
    }
}

CLAPPluginFormat::CLAPPluginFormat() = default;
bool getOpenStudioCLAPParameterRange(juce::AudioProcessor* processor, int index, double& minimum, double& maximum)
{
    if (!processor || !juce::isPositiveAndBelow(index, processor->getParameters().size())) return false;
    if (const auto* parameter = dynamic_cast<const CLAPParameter*>(processor->getParameters()[index]))
    {
        minimum = parameter->getNativeMinimum(); maximum = parameter->getNativeMaximum(); return true;
    }
    return false;
}
CLAPPluginFormat::~CLAPPluginFormat() = default;
bool getOpenStudioCLAPParameterReferenceGeneration(juce::AudioProcessor* processor, int index, uint64_t& generation)
{
    if (!processor || !juce::isPositiveAndBelow(index, processor->getParameters().size())) return false;
    if (const auto* parameter = dynamic_cast<const CLAPParameter*>(processor->getParameters()[index]))
    { generation = parameter->getReferenceGeneration(); return true; }
    return false;
}
juce::Array<juce::var> takeOpenStudioCLAPParameterClears(juce::AudioProcessor* processor)
{
    if (auto* instance = dynamic_cast<CLAPPluginInstance*>(processor)) return instance->takeParameterClears();
    return {};
}

bool CLAPPluginFormat::fileMightContainThisPluginType(const juce::String& fileOrIdentifier)
{
    return fileOrIdentifier.endsWithIgnoreCase(".clap");
}

juce::String CLAPPluginFormat::getNameOfPluginFromIdentifier(const juce::String& fileOrIdentifier)
{
    return juce::File(fileOrIdentifier).getFileNameWithoutExtension();
}

bool CLAPPluginFormat::pluginNeedsRescanning(const juce::PluginDescription& desc)
{
    const juce::File module(desc.fileOrIdentifier);
    const auto binary = clapBinaryFile(module);
    return binary == juce::File() || clapModificationTime(module, binary) != desc.lastFileModTime;
}

bool CLAPPluginFormat::doesPluginStillExist(const juce::PluginDescription& desc)
{
    return clapBinaryFile(juce::File(desc.fileOrIdentifier)) != juce::File();
}

juce::FileSearchPath CLAPPluginFormat::getDefaultLocationsToSearch()
{
    juce::FileSearchPath paths;

#ifdef _WIN32
    paths.add(juce::File("C:\\Program Files\\Common Files\\CLAP"));
    paths.add(juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory)
                  .getParentDirectory().getChildFile("Local").getChildFile("Programs").getChildFile("Common Files").getChildFile("CLAP"));
#elif __APPLE__
    paths.add(juce::File("/Library/Audio/Plug-Ins/CLAP"));
    paths.add(juce::File::getSpecialLocation(juce::File::userHomeDirectory)
                  .getChildFile("Library/Audio/Plug-Ins/CLAP"));
#else
    paths.add(juce::File("/usr/lib/clap"));
    paths.add(juce::File::getSpecialLocation(juce::File::userHomeDirectory)
                  .getChildFile(".clap"));
#endif

    return paths;
}

juce::StringArray CLAPPluginFormat::searchPathsForPlugins(const juce::FileSearchPath& directoriesToSearch,
                                                           bool recursive, bool allowAsync)
{
    juce::ignoreUnused(allowAsync);
    juce::StringArray results;

    for (int i = 0; i < directoriesToSearch.getNumPaths(); ++i)
    {
        auto dir = directoriesToSearch[i];
        if (!dir.isDirectory()) continue;

       #if JUCE_MAC
        // Stop at a CLAP bundle. Its contents can include helper binaries and
        // nested resources with the same suffix, all part of one candidate.
        std::vector<juce::File> pending { dir };
        while (!pending.empty())
        {
            const auto folder = pending.back();
            pending.pop_back();
            if (folder.hasFileExtension("clap")) { results.add(folder.getFullPathName()); continue; }
            for (const auto& child : folder.findChildFiles(juce::File::findFilesAndDirectories, false))
            {
                if (child.hasFileExtension("clap")) results.add(child.getFullPathName());
                else if (recursive && child.isDirectory() && !child.isSymbolicLink()) pending.push_back(child);
            }
        }
       #else
        juce::Array<juce::File> files;
        dir.findChildFiles(files, juce::File::findFiles, recursive, "*.clap");

        for (const auto& f : files)
            results.add(f.getFullPathName());
       #endif
    }

    return results;
}

void CLAPPluginFormat::findAllTypesForFile(juce::OwnedArray<juce::PluginDescription>& results,
                                            const juce::String& fileOrIdentifier)
{
    juce::String ignored;
    findAllTypesWithDiagnostics(results, fileOrIdentifier, ignored);
}

void CLAPPluginFormat::findAllTypesWithDiagnostics(juce::OwnedArray<juce::PluginDescription>& results,
                                                     const juce::String& fileOrIdentifier,
                                                     juce::String& error)
{
    error.clear();
    juce::File file(fileOrIdentifier);
    const auto binary = clapBinaryFile(file);
    if (binary == juce::File())
    {
        error = "The CLAP module is missing or its bundle executable is invalid.";
        logClapDiagnostic(error + " " + fileOrIdentifier);
        return;
    }

    // Load the shared library
    juce::String loadError;
    LibHandle lib = loadLib(binary.getFullPathName(), loadError);
    if (!lib)
    {
        error = "Unable to load the CLAP module.";
        const auto detail = loadError.replace(fileOrIdentifier, file.getFileName())
                                     .replaceCharacters("\r\n\t", "   ").trim().substring(0, 400);
        if (detail.isNotEmpty() && !detail.containsAnyOf("/\\"))
            error += " " + detail;
        logClapDiagnostic("Failed to load '" + fileOrIdentifier + "': "
                          + (loadError.isNotEmpty() ? loadError : "unknown loader error"));
        return;
    }

    auto* entry = (const clap_plugin_entry_t*)getSymbol(lib, "clap_entry");
    if (!entry)
    {
        error = "Missing clap_entry symbol.";
        logClapDiagnostic("Missing clap_entry symbol in: " + fileOrIdentifier);
        freeLib(lib);
        return;
    }

    if (!clap_version_is_compatible(entry->clap_version))
    {
        error = "Incompatible CLAP version.";
        logClapDiagnostic("Incompatible CLAP version in: " + fileOrIdentifier);
        freeLib(lib);
        return;
    }

    if (entry->init == nullptr || entry->deinit == nullptr || entry->get_factory == nullptr)
    {
        error = "Incomplete CLAP entry callbacks.";
        logClapDiagnostic("Incomplete CLAP entry callbacks in: " + fileOrIdentifier);
        freeLib(lib);
        return;
    }

    if (!entry->init(fileOrIdentifier.toRawUTF8()))
    {
        error = "CLAP entry initialization failed.";
        logClapDiagnostic("CLAP entry initialization failed for: " + fileOrIdentifier);
        freeLib(lib);
        return;
    }

    auto* factory = (const clap_plugin_factory_t*)entry->get_factory(CLAP_PLUGIN_FACTORY_ID);
    if (factory == nullptr)
    {
        error = "No plugin factory was exposed.";
        logClapDiagnostic("No plugin factory was exposed by: " + fileOrIdentifier);
    }
    else if (factory->get_plugin_count == nullptr || factory->get_plugin_descriptor == nullptr)
    {
        error = "Incomplete plugin factory callbacks.";
        logClapDiagnostic("Incomplete plugin factory callbacks in: " + fileOrIdentifier);
    }
    else
    {
        const uint32_t count = factory->get_plugin_count(factory);
        for (uint32_t i = 0; i < count; ++i)
        {
            auto* desc = factory->get_plugin_descriptor(factory, i);
            if (!desc) continue;

            auto* pd = new juce::PluginDescription();
            populateClapDescription(*pd, *desc, file, binary, count > 1);

            results.add(pd);
        }
    }

    entry->deinit();
    freeLib(lib);
}

void CLAPPluginFormat::createPluginInstance(const juce::PluginDescription& desc,
                                            double initialSampleRate, int initialBufferSize,
                                            PluginCreationCallback callback)
{
    juce::ignoreUnused(initialSampleRate, initialBufferSize);

    juce::String fileOrId = desc.fileOrIdentifier;

    const auto binary = clapBinaryFile(juce::File(fileOrId));
    if (binary == juce::File())
    {
        callback(nullptr, "The CLAP module is missing or its bundle executable is invalid.");
        return;
    }
    juce::String loadError;
    LibHandle lib = loadLib(binary.getFullPathName(), loadError);
    if (!lib)
    {
        const auto message = "Failed to load CLAP library '" + fileOrId + "': "
                           + (loadError.isNotEmpty() ? loadError : "unknown loader error");
        logClapDiagnostic(message);
        callback(nullptr, message);
        return;
    }

    auto* entry = (const clap_plugin_entry_t*)getSymbol(lib, "clap_entry");
    if (!entry)
    {
        freeLib(lib);
        const auto message = "Missing clap_entry symbol in: " + fileOrId;
        logClapDiagnostic(message);
        callback(nullptr, message);
        return;
    }

    if (!clap_version_is_compatible(entry->clap_version))
    {
        freeLib(lib);
        const auto message = "Incompatible CLAP version in: " + fileOrId;
        logClapDiagnostic(message);
        callback(nullptr, message);
        return;
    }

    if (entry->init == nullptr || entry->deinit == nullptr || entry->get_factory == nullptr)
    {
        freeLib(lib);
        const auto message = "Incomplete CLAP entry callbacks in: " + fileOrId;
        logClapDiagnostic(message);
        callback(nullptr, message);
        return;
    }

    if (!entry->init(fileOrId.toRawUTF8()))
    {
        freeLib(lib);
        const auto message = "CLAP entry initialization failed for: " + fileOrId;
        logClapDiagnostic(message);
        callback(nullptr, message);
        return;
    }

    auto* factory = (const clap_plugin_factory_t*)entry->get_factory(CLAP_PLUGIN_FACTORY_ID);
    if (!factory || factory->get_plugin_count == nullptr
                 || factory->get_plugin_descriptor == nullptr
                 || factory->create_plugin == nullptr)
    {
        entry->deinit();
        freeLib(lib);
        const auto message = "No valid CLAP plugin factory in: " + fileOrId;
        logClapDiagnostic(message);
        callback(nullptr, message);
        return;
    }

    // A CLAP module may expose multiple plugin classes. Never substitute another
    // class just because it lives in the same module.
    const uint32_t count = factory->get_plugin_count(factory);
    const int requestedId = desc.uniqueId != 0 ? desc.uniqueId : desc.deprecatedUid;
    std::vector<const clap_plugin_descriptor_t*> matchingDescriptors;

    for (uint32_t i = 0; i < count; ++i)
    {
        auto* pluginDesc = factory->get_plugin_descriptor(factory, i);
        if (pluginDesc == nullptr || pluginDesc->id == nullptr)
            continue;

        if (juce::String(pluginDesc->id).hashCode() == requestedId)
            matchingDescriptors.push_back(pluginDesc);
    }

    if (matchingDescriptors.size() > 1)
    {
        std::vector<const clap_plugin_descriptor_t*> metadataMatches;
        for (const auto* candidate : matchingDescriptors)
        {
            const bool nameMatches = desc.name.isEmpty()
                || juce::String(candidate->name ? candidate->name : "") == desc.name;
            const bool vendorMatches = desc.manufacturerName.isEmpty()
                || juce::String(candidate->vendor ? candidate->vendor : "") == desc.manufacturerName;

            if (nameMatches && vendorMatches)
                metadataMatches.push_back(candidate);
        }

        matchingDescriptors = std::move(metadataMatches);
    }

    if (matchingDescriptors.size() != 1)
    {
        entry->deinit();
        freeLib(lib);
        const auto reason = matchingDescriptors.empty()
            ? "was not found"
            : "is ambiguous because multiple classes have the same stored ID";
        const auto message = "Requested CLAP class '" + desc.name + "' (ID 0x"
                           + juce::String::toHexString(requestedId) + ") " + reason
                           + " in module: " + fileOrId;
        logClapDiagnostic(message);
        callback(nullptr, message);
        return;
    }

    const auto* matchedDescriptor = matchingDescriptors.front();
    auto host = std::make_unique<CLAPHostContext>();
    const clap_plugin_t* clapPlugin = factory->create_plugin(factory, &host->host, matchedDescriptor->id);

    if (!clapPlugin)
    {
        entry->deinit();
        freeLib(lib);
        const auto message = "CLAP factory failed to create class '"
                           + juce::String(matchedDescriptor->id) + "' from: " + fileOrId;
        logClapDiagnostic(message);
        callback(nullptr, message);
        return;
    }

    const auto missingCallbacks = getMissingClapPluginCallbacks(clapPlugin);
    if (missingCallbacks.isNotEmpty())
    {
        if (clapPlugin->destroy != nullptr)
            clapPlugin->destroy(clapPlugin);
        entry->deinit();
        freeLib(lib);
        const auto message = "CLAP class '" + juce::String(matchedDescriptor->id)
                           + "' is missing required fields/callbacks (" + missingCallbacks
                           + ") in: " + fileOrId;
        logClapDiagnostic(message);
        callback(nullptr, message);
        return;
    }

    const auto returnedClassId = clapPlugin->desc->id != nullptr
        ? juce::String(clapPlugin->desc->id)
        : juce::String();
    if (returnedClassId != juce::String(matchedDescriptor->id))
    {
        clapPlugin->destroy(clapPlugin);
        entry->deinit();
        freeLib(lib);
        const auto message = "CLAP factory returned class '" + returnedClassId
                           + "' when '" + juce::String(matchedDescriptor->id)
                           + "' was requested from: " + fileOrId;
        logClapDiagnostic(message);
        callback(nullptr, message);
        return;
    }

    host->plugin = clapPlugin;
    if (!clapPlugin->init(clapPlugin))
    {
        host->stop();
        clapPlugin->destroy(clapPlugin);
        entry->deinit();
        freeLib(lib);
        const auto message = "CLAP plugin initialization failed: " + fileOrId;
        logClapDiagnostic(message);
        callback(nullptr, message);
        return;
    }

    host->plugin = clapPlugin;

    auto instanceDescription = desc;
    populateClapDescription(instanceDescription,
                            *matchedDescriptor,
                            juce::File(fileOrId),
                            binary,
                            count > 1);
    instanceDescription.deprecatedUid = desc.deprecatedUid;
    updateClapChannelMetadata(*clapPlugin, instanceDescription);

    // Note: we do NOT call entry->deinit() here because the plugin is still alive.
    // The CLAPPluginInstance destructor handles cleanup.
    std::unique_ptr<CLAPPluginInstance> instance;
    try {
        instance = std::make_unique<CLAPPluginInstance>(lib, clapPlugin,
            std::move(instanceDescription), host);
    } catch (const std::exception& error) {
        // A rejected plugin may still call its host while being destroyed.
        host->stop();
        clapPlugin->destroy(clapPlugin); entry->deinit(); freeLib(lib);
        callback(nullptr, "CLAP initialization rejected: " + juce::String(error.what()));
        return;
    }
    callback(std::move(instance), {});
}
