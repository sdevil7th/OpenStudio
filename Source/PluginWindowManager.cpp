#include "NativeWindowTheme.h"
#include "PluginWindowManager.h"
#include "IsolatedPlugin.h"
#include "ARADebug.h"

#if JUCE_WINDOWS
 #include <windows.h>
#endif

namespace
{
// Preserve compile-time argument elision through this local logging wrapper.
#define logPluginWindowDebug(...) logARADebugLine(__VA_ARGS__)

juce::String scopeToString(PluginWindowManager::PluginEditorTarget::Scope scope)
{
    switch (scope)
    {
        case PluginWindowManager::PluginEditorTarget::Scope::TrackInputFX: return "track_input_fx";
        case PluginWindowManager::PluginEditorTarget::Scope::TrackFX: return "track_fx";
        case PluginWindowManager::PluginEditorTarget::Scope::Instrument: return "instrument";
        case PluginWindowManager::PluginEditorTarget::Scope::MasterFX: return "master_fx";
        case PluginWindowManager::PluginEditorTarget::Scope::MonitoringFX: return "monitoring_fx";
    }

    return "track_fx";
}

std::optional<PluginWindowManager::PluginEditorTarget::Scope> stringToScope(const juce::String& scope)
{
    if (scope == "track_input_fx") return PluginWindowManager::PluginEditorTarget::Scope::TrackInputFX;
    if (scope == "track_fx") return PluginWindowManager::PluginEditorTarget::Scope::TrackFX;
    if (scope == "instrument") return PluginWindowManager::PluginEditorTarget::Scope::Instrument;
    if (scope == "master_fx") return PluginWindowManager::PluginEditorTarget::Scope::MasterFX;
    if (scope == "monitoring_fx") return PluginWindowManager::PluginEditorTarget::Scope::MonitoringFX;
    return std::nullopt;
}

juce::String functionKeyForDom(int keyCode)
{
    if (keyCode == juce::KeyPress::F1Key) return "F1";
    if (keyCode == juce::KeyPress::F2Key) return "F2";
    if (keyCode == juce::KeyPress::F3Key) return "F3";
    if (keyCode == juce::KeyPress::F4Key) return "F4";
    if (keyCode == juce::KeyPress::F5Key) return "F5";
    if (keyCode == juce::KeyPress::F6Key) return "F6";
    if (keyCode == juce::KeyPress::F7Key) return "F7";
    if (keyCode == juce::KeyPress::F8Key) return "F8";
    if (keyCode == juce::KeyPress::F9Key) return "F9";
    if (keyCode == juce::KeyPress::F10Key) return "F10";
    if (keyCode == juce::KeyPress::F11Key) return "F11";
    if (keyCode == juce::KeyPress::F12Key) return "F12";
    return {};
}

juce::String numberPadKeyForDom(int keyCode, bool code)
{
    const auto digit = [keyCode, code](int candidate, const char* value, const char* domCode)
    {
        return keyCode == candidate ? juce::String(code ? domCode : value) : juce::String();
    };

    if (auto value = digit(juce::KeyPress::numberPad0, "0", "Numpad0"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPad1, "1", "Numpad1"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPad2, "2", "Numpad2"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPad3, "3", "Numpad3"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPad4, "4", "Numpad4"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPad5, "5", "Numpad5"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPad6, "6", "Numpad6"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPad7, "7", "Numpad7"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPad8, "8", "Numpad8"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPad9, "9", "Numpad9"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPadAdd, "+", "NumpadAdd"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPadSubtract, "-", "NumpadSubtract"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPadMultiply, "*", "NumpadMultiply"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPadDivide, "/", "NumpadDivide"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPadSeparator, ",", "NumpadComma"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPadDecimalPoint, ".", "NumpadDecimal"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPadEquals, "=", "NumpadEqual"); value.isNotEmpty()) return value;
    if (auto value = digit(juce::KeyPress::numberPadDelete, "Delete", "NumpadDecimal"); value.isNotEmpty()) return value;
    return {};
}

juce::String normaliseKeyForDom(const juce::KeyPress& key)
{
    const auto keyCode = key.getKeyCode();
    const auto modifiers = key.getModifiers();

    if ((keyCode >= 'A' && keyCode <= 'Z') || (keyCode >= 'a' && keyCode <= 'z'))
    {
        const juce::juce_wchar upper = static_cast<juce::juce_wchar>(juce::CharacterFunctions::toUpperCase(keyCode));
        return juce::String::charToString(modifiers.isShiftDown() ? upper
                                                                  : juce::CharacterFunctions::toLowerCase(upper));
    }

    if (keyCode >= '0' && keyCode <= '9')
        return juce::String::charToString(static_cast<juce::juce_wchar>(keyCode));

    if (keyCode == juce::KeyPress::spaceKey) return " ";
    if (keyCode == juce::KeyPress::returnKey) return "Enter";
    if (keyCode == juce::KeyPress::tabKey) return "Tab";
    if (keyCode == juce::KeyPress::escapeKey) return "Escape";
    if (keyCode == juce::KeyPress::deleteKey) return "Delete";
    if (keyCode == juce::KeyPress::backspaceKey) return "Backspace";
    if (keyCode == juce::KeyPress::leftKey) return "ArrowLeft";
    if (keyCode == juce::KeyPress::rightKey) return "ArrowRight";
    if (keyCode == juce::KeyPress::upKey) return "ArrowUp";
    if (keyCode == juce::KeyPress::downKey) return "ArrowDown";
    if (keyCode == juce::KeyPress::insertKey) return "Insert";
    if (keyCode == juce::KeyPress::pageUpKey) return "PageUp";
    if (keyCode == juce::KeyPress::pageDownKey) return "PageDown";
    if (keyCode == juce::KeyPress::homeKey) return "Home";
    if (keyCode == juce::KeyPress::endKey) return "End";
    if (const auto functionKey = functionKeyForDom(keyCode); functionKey.isNotEmpty()) return functionKey;
    if (const auto numberPadKey = numberPadKeyForDom(keyCode, false); numberPadKey.isNotEmpty()) return numberPadKey;
    if (keyCode == ',') return ",";

    if (const auto textChar = key.getTextCharacter(); textChar != 0)
        return juce::String::charToString(textChar);

    return {};
}

juce::String normaliseCodeForDom(const juce::KeyPress& key)
{
    const auto keyCode = key.getKeyCode();

    if ((keyCode >= 'A' && keyCode <= 'Z') || (keyCode >= 'a' && keyCode <= 'z'))
    {
        const juce::juce_wchar upper = static_cast<juce::juce_wchar>(juce::CharacterFunctions::toUpperCase(keyCode));
        return "Key" + juce::String::charToString(upper);
    }

    if (keyCode >= '0' && keyCode <= '9')
        return "Digit" + juce::String::charToString(static_cast<juce::juce_wchar>(keyCode));

    if (keyCode == juce::KeyPress::spaceKey) return "Space";
    if (keyCode == juce::KeyPress::returnKey) return "Enter";
    if (keyCode == juce::KeyPress::tabKey) return "Tab";
    if (keyCode == juce::KeyPress::escapeKey) return "Escape";
    if (keyCode == juce::KeyPress::deleteKey) return "Delete";
    if (keyCode == juce::KeyPress::backspaceKey) return "Backspace";
    if (keyCode == juce::KeyPress::leftKey) return "ArrowLeft";
    if (keyCode == juce::KeyPress::rightKey) return "ArrowRight";
    if (keyCode == juce::KeyPress::upKey) return "ArrowUp";
    if (keyCode == juce::KeyPress::downKey) return "ArrowDown";
    if (keyCode == juce::KeyPress::insertKey) return "Insert";
    if (keyCode == juce::KeyPress::pageUpKey) return "PageUp";
    if (keyCode == juce::KeyPress::pageDownKey) return "PageDown";
    if (keyCode == juce::KeyPress::homeKey) return "Home";
    if (keyCode == juce::KeyPress::endKey) return "End";
    if (const auto functionKey = functionKeyForDom(keyCode); functionKey.isNotEmpty()) return functionKey;
    if (const auto numberPadKey = numberPadKeyForDom(keyCode, true); numberPadKey.isNotEmpty()) return numberPadKey;
    if (keyCode == ',') return "Comma";

    return {};
}

juce::var keyPressToVar(const juce::KeyPress& key, bool isRepeat)
{
    auto* obj = new juce::DynamicObject();
    const auto modifiers = key.getModifiers();

    obj->setProperty("key", normaliseKeyForDom(key));
    obj->setProperty("code", normaliseCodeForDom(key));
   #if JUCE_MAC
    obj->setProperty("ctrlKey", modifiers.isCtrlDown());
    obj->setProperty("metaKey", modifiers.isCommandDown());
   #else
    obj->setProperty("ctrlKey", modifiers.isCtrlDown());
    obj->setProperty("metaKey", false);
   #endif
    obj->setProperty("shiftKey", modifiers.isShiftDown());
    obj->setProperty("altKey", modifiers.isAltDown());
    obj->setProperty("repeat", isRepeat);
    obj->setProperty("source", "pluginWindow");
    return juce::var(obj);
}

bool shouldLogForwardedShortcut(const juce::KeyPress& key)
{
    const auto keyCode = key.getKeyCode();
    const auto modifiers = key.getModifiers();
    const bool ctrlOrCommand = modifiers.isCtrlDown() || modifiers.isCommandDown();
    return keyCode == juce::KeyPress::spaceKey
        || (ctrlOrCommand && (keyCode == 'z' || keyCode == 'Z'));
}

bool isNativePluginHistoryShortcut(const juce::KeyPress& key)
{
    const auto modifiers = key.getModifiers();
   #if JUCE_MAC
    const bool hasPrimaryModifier = modifiers.isCommandDown() && ! modifiers.isCtrlDown();
   #else
    const bool hasPrimaryModifier = modifiers.isCtrlDown() && ! modifiers.isCommandDown();
   #endif
    if (! hasPrimaryModifier || modifiers.isAltDown())
        return false;

    const auto keyCode = juce::CharacterFunctions::toUpperCase(key.getKeyCode());
    if (keyCode == 'Z')
        return true; // Undo, plus Shift for Redo.

    return keyCode == 'Y' && ! modifiers.isShiftDown(); // Alternate Redo.
}
}

juce::String PluginWindowManager::PluginEditorTarget::getStableKey() const
{
    return scopeToString(scope) + "|" + trackId + "|" + juce::String(fxIndex);
}

juce::var PluginWindowManager::PluginEditorTarget::toVar() const
{
    auto* obj = new juce::DynamicObject();
    obj->setProperty("scope", scopeToString(scope));
    obj->setProperty("trackId", trackId);
    obj->setProperty("fxIndex", fxIndex);
    return juce::var(obj);
}

std::optional<PluginWindowManager::PluginEditorTarget> PluginWindowManager::PluginEditorTarget::fromVar(const juce::var& value)
{
    if (!value.isObject())
        return std::nullopt;

    auto* obj = value.getDynamicObject();
    if (obj == nullptr)
        return std::nullopt;

    auto scope = stringToScope(obj->getProperty("scope").toString());
    if (!scope.has_value())
        return std::nullopt;

    PluginEditorTarget target;
    target.scope = *scope;
    target.trackId = obj->getProperty("trackId").toString();
    target.fxIndex = static_cast<int>(obj->getProperty("fxIndex"));
    return target;
}

//==============================================================================
// PluginWindow implementation

PluginWindowManager::PluginWindow::PluginWindow(PluginWindowManager& ownerIn,
                                                juce::AudioProcessor& proc,
                                                const juce::String& title,
                                                const PluginEditorTarget& targetIn,
                                                std::shared_ptr<juce::AudioProcessor> keepAliveIn)
    : DocumentWindow(title,
                     juce::Colours::darkgrey,
                     DocumentWindow::allButtons),
      owner(ownerIn),
      processor(proc),
      keepAlive(std::move(keepAliveIn)),
      target(targetIn)
{
    setUsingNativeTitleBar(true);
    setResizable(true, false);
    applyNativeWindowTheme(*this);

    if (auto* editor = processor.createEditorAndMakeActive())
    {
        setContentOwned(editor, true);

        int w = juce::jmax(editor->getWidth(), 200);
        int h = juce::jmax(editor->getHeight(), 150);
        setSize(w, h);
        owner.positionWindow(*this);
        setVisible(true);
        toFront(true);
        if constexpr (kEnableARADebugDiagnostics) owner.logWindowEvent(target, "editor_opened", "title=" + title);
    }
}

PluginWindowManager::PluginWindow::~PluginWindow()
{
    if (auto* editor = dynamic_cast<juce::AudioProcessorEditor*>(getContentComponent()))
        processor.editorBeingDeleted(editor);
    clearContentComponent();
}

void PluginWindowManager::PluginWindow::closeButtonPressed()
{
    if constexpr (kEnableARADebugDiagnostics) owner.logWindowEvent(target, "editor_close_requested");
    setVisible(false);
}

bool PluginWindowManager::PluginWindow::keyPressed(const juce::KeyPress& key)
{
    // JUCE sends the key to the focused child editor before bubbling an
    // unhandled event through its parents. Reaching this window therefore
    // means the plugin already had its chance to consume the gesture.
    // A native editor has no host-visible parameter history, so claim its
    // unhandled Undo/Redo chords before any application-level forwarding.
    if (isNativePluginHistoryShortcut(key))
    {
        if constexpr (kEnableARADebugDiagnostics) owner.logWindowEvent(target, "host_claimed_plugin_history_key",
                             "key=" + normaliseKeyForDom(key) + " code=" + normaliseCodeForDom(key));
        return true;
    }

    if (DocumentWindow::keyPressed(key))
    {
        if (shouldLogForwardedShortcut(key))
            if constexpr (kEnableARADebugDiagnostics) owner.logWindowEvent(target, "plugin_consumed_key",
                                 "key=" + normaliseKeyForDom(key) + " code=" + normaliseCodeForDom(key));
        return true;
    }

    return owner.handlePluginWindowKeyPress(key, owner.currentNativeKeyIsRepeat);
}

void PluginWindowManager::PluginWindow::activeWindowStatusChanged()
{
    DocumentWindow::activeWindowStatusChanged();
    if (isActiveWindow())
        owner.focusedEditorTarget = target;
    else if (owner.focusedEditorTarget.has_value()
             && owner.focusedEditorTarget->getStableKey() == target.getStableKey())
        owner.focusedEditorTarget.reset();

    if constexpr (kEnableARADebugDiagnostics) owner.logWindowEvent(target, isActiveWindow() ? "editor_focused" : "editor_unfocused");
}

//==============================================================================
// PluginWindowManager implementation

PluginWindowManager::PluginWindowManager()
{
    startTimerHz(30);
#if JUCE_WINDOWS
    installKeyboardHook();
#endif
}

PluginWindowManager::~PluginWindowManager()
{
    deferredCallbacks.invalidate();
#if JUCE_WINDOWS
    removeKeyboardHook();
#endif
    stopTimer();
    closeAllEditorsSync();
}

void PluginWindowManager::setMainWindowComponent(juce::Component* component)
{
    mainWindowComponent = component;
}

juce::var PluginWindowManager::getOpenEditors() const
{
    juce::Array<juce::var> result;
    for (const auto& entry : activeWindows)
    {
        if (!entry.second) continue;
        auto* value = new juce::DynamicObject(); value->setProperty("id", "native:" + entry.second->editorId);
        value->setProperty("name", entry.first->getName()); value->setProperty("kind", "native");
        value->setProperty("target", entry.second->target.toVar()); result.add(juce::var(value));
    }
    return result;
}

bool PluginWindowManager::manageEditor(const juce::String& id, bool close)
{
    for (const auto& entry : activeWindows)
    {
        if (!entry.second || "native:" + entry.second->editorId != id) continue;
        if (close) { closeEditorSync(entry.first); return true; }
        entry.second->setVisible(true); entry.second->toFront(true); return true;
    }
    return false;
}

void PluginWindowManager::setShortcutForwardCallback(ShortcutForwardCallback callback)
{
    shortcutForwardCallback = std::move(callback);
}

void PluginWindowManager::openEditor(juce::AudioProcessor* processor, const juce::String& windowTitle,
                                     const PluginEditorTarget& target)
{
    if (processor == nullptr)
        return;

    auto it = activeWindows.find(processor);
    if (it != activeWindows.end())
    {
        if (it->second != nullptr)
        {
            it->second->setVisible(true);
            positionWindow(*it->second);
            it->second->toFront(true);
            if constexpr (kEnableARADebugDiagnostics) logWindowEvent(target, "editor_reopened_to_front");
        }
        return;
    }

    if (!processor->hasEditor())
        return;

    auto window = std::make_unique<PluginWindow>(*this, *processor, windowTitle, target);
    if (window->getContentComponent() == nullptr)
        return;

    activeWindows[processor] = std::move(window);
}

void PluginWindowManager::openEditor(std::shared_ptr<juce::AudioProcessor> processor, const juce::String& windowTitle,
                                     const PluginEditorTarget& target)
{
    if (!processor)
        return;

    auto* rawProcessor = processor.get();
    auto it = activeWindows.find(rawProcessor);
    if (it != activeWindows.end())
    {
        if (it->second != nullptr)
        {
            it->second->setVisible(true);
            positionWindow(*it->second);
            it->second->toFront(true);
            if constexpr (kEnableARADebugDiagnostics) logWindowEvent(target, "editor_reopened_to_front");
        }
        return;
    }

    if (!rawProcessor->hasEditor())
        return;

    auto window = std::make_unique<PluginWindow>(*this, *rawProcessor, windowTitle, target, std::move(processor));
    if (window->getContentComponent() == nullptr)
        return;

    activeWindows[rawProcessor] = std::move(window);
}

void PluginWindowManager::closeEditor(juce::AudioProcessor* processor)
{
    if (processor == nullptr)
        return;

    auto it = activeWindows.find(processor);
    if (it != activeWindows.end())
    {
        juce::String name = processor->getName();
        if (focusedEditorTarget.has_value()
            && focusedEditorTarget->getStableKey() == it->second->target.getStableKey())
            focusedEditorTarget.reset();
        if constexpr (kEnableARADebugDiagnostics) logWindowEvent(it->second->target, "editor_closed");
        activeWindows.erase(it);
        juce::Logger::writeToLog("PluginWindowManager: Closed window for " + name);
    }
}

void PluginWindowManager::closeEditorSync(juce::AudioProcessor* processor)
{
    if (processor == nullptr)
        return;

    auto it = activeWindows.find(processor);
    if (it != activeWindows.end())
    {
        juce::Logger::writeToLog("PluginWindowManager: Closing editor synchronously for: " + processor->getName());
        if (focusedEditorTarget.has_value()
            && focusedEditorTarget->getStableKey() == it->second->target.getStableKey())
            focusedEditorTarget.reset();
        if constexpr (kEnableARADebugDiagnostics) logWindowEvent(it->second->target, "editor_closed_sync");
        activeWindows.erase(it);
    }
}

void PluginWindowManager::closeEditorsForTrack(const std::vector<juce::AudioProcessor*>& processors)
{
    for (auto* proc : processors)
    {
        if (proc == nullptr)
            continue;

        auto it = activeWindows.find(proc);
        if (it != activeWindows.end())
        {
            juce::Logger::writeToLog("PluginWindowManager: Closing editor for track processor: " + proc->getName());
            if (focusedEditorTarget.has_value()
                && focusedEditorTarget->getStableKey() == it->second->target.getStableKey())
                focusedEditorTarget.reset();
            if constexpr (kEnableARADebugDiagnostics) logWindowEvent(it->second->target, "editor_closed_for_track");
            activeWindows.erase(it);
        }
    }
}

void PluginWindowManager::closeAllEditors()
{
    juce::MessageManager::callAsync([this, lifetime = deferredCallbacks.token()]()
    {
        if (!MessageThreadLifetime::accepts(lifetime)) return;
        focusedEditorTarget.reset();
        activeWindows.clear();
        juce::Logger::writeToLog("PluginWindowManager: Closed all plugin windows");
    });
}

void PluginWindowManager::closeAllEditorsSync()
{
    focusedEditorTarget.reset();
    activeWindows.clear();
    juce::Logger::writeToLog("PluginWindowManager: Closed all plugin windows (sync)");
}

bool PluginWindowManager::isEditorVisible(const PluginEditorTarget& target) const
{
    for (const auto& entry : activeWindows)
        if (entry.second && entry.second->target.getStableKey() == target.getStableKey()
            && entry.second->isVisible())
            return true;
    return false;
}

bool PluginWindowManager::isEditorOpen(juce::AudioProcessor* processor) const
{
    return activeWindows.find(processor) != activeWindows.end();
}

std::optional<PluginWindowManager::PluginEditorTarget> PluginWindowManager::getFocusedEditorTarget() const
{
    for (const auto& [processor, window] : activeWindows)
        if (const auto* isolated = dynamic_cast<IsolatedPlugin*>(processor); isolated && isolated->remoteEditorHasFocus())
            return window->target;
    return focusedEditorTarget;
}

bool PluginWindowManager::handlePluginWindowKeyPress(const juce::KeyPress& key, bool isRepeat) const
{
    // Defense in depth for every native forwarding entry point. PluginWindow
    // normally claims this first after child-editor bubbling.
    if (isNativePluginHistoryShortcut(key))
        return true;

    if (!shortcutForwardCallback)
        return false;

    if (shouldSuppressDuplicateForward(key))
        return true;

    const auto payload = keyPressToVar(key, isRepeat);
    auto* obj = payload.getDynamicObject();
    if (obj == nullptr)
        return false;

    if (obj->getProperty("key").toString().isEmpty()
        && obj->getProperty("code").toString().isEmpty())
    {
        return false;
    }

    if (shouldLogForwardedShortcut(key))
        logPluginWindowDebug("PluginWindowManager: forwarding shortcut key="
            + obj->getProperty("key").toString()
            + " code=" + obj->getProperty("code").toString());

    shortcutForwardCallback(payload);
    return true;
}

bool PluginWindowManager::shouldSuppressDuplicateForward(const juce::KeyPress& key) const
{
    const auto modifiers = key.getModifiers();
    const juce::String signature = juce::String(key.getKeyCode())
        + "|" + juce::String(modifiers.isCtrlDown() || modifiers.isCommandDown() ? 1 : 0)
        + "|" + juce::String(modifiers.isShiftDown() ? 1 : 0)
        + "|" + juce::String(modifiers.isAltDown() ? 1 : 0)
        + "|" + juce::String(modifiers.isCommandDown() ? 1 : 0);

    const double nowMs = juce::Time::getMillisecondCounterHiRes();
    constexpr double duplicateWindowMs = 60.0;

    if (signature == lastForwardedShortcutSignature
        && (nowMs - lastForwardedShortcutTimestampMs) <= duplicateWindowMs)
    {
        if (shouldLogForwardedShortcut(key))
            logPluginWindowDebug("PluginWindowManager: suppressed duplicate shortcut key="
                + normaliseKeyForDom(key) + " code=" + normaliseCodeForDom(key));
        return true;
    }

    lastForwardedShortcutSignature = signature;
    lastForwardedShortcutTimestampMs = nowMs;
    return false;
}

void PluginWindowManager::positionWindow(PluginWindow& window) const
{
    auto bounds = window.getBounds();
    auto displayArea = juce::Desktop::getInstance().getDisplays().getPrimaryDisplay()->userBounds
                           .getSmallestIntegerContainer();

    if (mainWindowComponent != nullptr)
    {
        const auto ownerBounds = mainWindowComponent->getTopLevelComponent() != nullptr
            ? mainWindowComponent->getTopLevelComponent()->getScreenBounds()
            : mainWindowComponent->getScreenBounds();

        if (auto* display = juce::Desktop::getInstance().getDisplays().getDisplayForRect(ownerBounds))
            displayArea = display->userBounds.getSmallestIntegerContainer();
    }

    bounds.setSize(juce::jmin(bounds.getWidth(), displayArea.getWidth() - 16),
                   juce::jmin(bounds.getHeight(), displayArea.getHeight() - 16));
    bounds.setCentre(displayArea.getCentre());
    bounds = bounds.constrainedWithin(displayArea.reduced(8));
    window.setBounds(bounds);

}

void PluginWindowManager::timerCallback()
{
    for (auto it = activeWindows.begin(); it != activeWindows.end();)
    {
        auto& window = *it->second;
        if (auto* isolated = dynamic_cast<IsolatedPlugin*>(it->first))
        {
            juce::KeyPress key; bool repeat = false;
            // Bound work per UI tick; the worker only queues keys its editor did
            // not consume, and actual foreground PID is rechecked at delivery.
            for (int i = 0; i < 16 && isolated->takeUnhandledKey(key, repeat); ++i)
                handlePluginWindowKeyPress(key, repeat);
        }
        const bool isVisible = window.isVisible();

        if (!isVisible)
        {
            if (focusedEditorTarget.has_value()
                && focusedEditorTarget->getStableKey() == window.target.getStableKey())
                focusedEditorTarget.reset();
            if constexpr (kEnableARADebugDiagnostics) logWindowEvent(window.target, "editor_closed_after_hidden");
            it = activeWindows.erase(it);
            continue;
        }
        ++it;
    }
}

void PluginWindowManager::logWindowEvent(const PluginEditorTarget& target, const juce::String& event,
                                         const juce::String& extra) const
{
#if OPENSTUDIO_ENABLE_CALLBACK_DIAGNOSTICS
    juce::String line = "PluginWindow event: event=" + event
        + " scope=" + scopeToString(target.scope)
        + " trackId=" + (target.trackId.isNotEmpty() ? target.trackId : juce::String("<none>"))
        + " fxIndex=" + juce::String(target.fxIndex);
    if (extra.isNotEmpty())
        line += " " + extra;
    logPluginWindowDebug(line);
#else
    juce::ignoreUnused(target, event, extra);
#endif
}

//==============================================================================
// Win32 keyboard observer preserves repeat information but never consumes keys.
// Native plug-in text fields and controls must get the first chance at Space.
#if JUCE_WINDOWS

// Deliberately do not hook Undo/Redo here. A native child HWND is not required
// to bubble an unhandled WM_KEYDOWN through JUCE, and a pre-dispatch hook cannot
// know whether the plugin would consume its own history. If the child consumes
// the chord, the plugin owns it. If it drops the chord, nothing reaches the DAW.
// If JUCE does receive an unhandled bubble, PluginWindow::keyPressed claims it.
PluginWindowManager* PluginWindowManager::hookInstance = nullptr;

static LRESULT CALLBACK pluginWindowKeyboardHookProc (int nCode, WPARAM wParam, LPARAM lParam)
{
    auto* inst = PluginWindowManager::hookInstance;
    if (nCode >= 0 && inst != nullptr)
    {
        // Only intercept key-down events (bit 31 of lParam = 0 means key down).
        // Bit 30 distinguishes auto-repeat from the initial press.
        const bool isKeyDown = (lParam & (1 << 31)) == 0;
        const bool isRepeat = (lParam & (1 << 30)) != 0;

        if (isKeyDown && inst->isPluginWindowFocused())
            inst->noteNativeKeyRepeat(isRepeat);
        juce::ignoreUnused(wParam);
    }

    return CallNextHookEx (nullptr, nCode, wParam, lParam);
}

void PluginWindowManager::installKeyboardHook()
{
    hookInstance = this;
    keyboardHook = static_cast<void*> (
        SetWindowsHookExW (WH_KEYBOARD, pluginWindowKeyboardHookProc,
                           nullptr, GetCurrentThreadId()));
    if (keyboardHook != nullptr)
        logPluginWindowDebug ("PluginWindowManager: Win32 keyboard hook installed");
}

void PluginWindowManager::removeKeyboardHook()
{
    if (keyboardHook != nullptr)
    {
        UnhookWindowsHookEx (static_cast<HHOOK> (keyboardHook));
        keyboardHook = nullptr;
        logPluginWindowDebug ("PluginWindowManager: Win32 keyboard hook removed");
    }
    hookInstance = nullptr;
}

bool PluginWindowManager::isPluginWindowFocused() const
{
    HWND focusedHwnd = GetFocus();
    if (focusedHwnd == nullptr)
        return false;

    for (const auto& [proc, window] : activeWindows)
    {
        if (window == nullptr || ! window->isVisible())
            continue;

        if (auto* peer = window->getPeer())
        {
            auto windowHwnd = static_cast<HWND> (peer->getNativeHandle());
            if (focusedHwnd == windowHwnd || IsChild (windowHwnd, focusedHwnd))
                return true;
        }
    }

    return false;
}

#endif // JUCE_WINDOWS
