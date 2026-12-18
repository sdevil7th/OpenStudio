import { AudioDeviceStatus } from "./AudioDeviceStatus";
import { useState, useEffect, useCallback, useMemo } from "react";
import { Minus, Square, X, Copy } from "lucide-react";
import { EditMenu } from "./menus/EditMenu";
import { MenuDropdown, MenuItemProps } from "./menus/MenuDropdown";
import { THEME_ACTION_IDS, executeAvailableRegisteredAction, getDisplayEffectiveShortcut, getRegisteredActions } from "../store/actionRegistry";
import { useDAWStore, THEME_PRESETS } from "../store/useDAWStore";
import { useShallow } from "zustand/shallow";
import { nativeBridge } from "../services/NativeBridge";
import { usesNativeWindowChrome } from "../utils/windowEnvironment";
import { GRID_TYPE_MODE_OPTIONS } from "../utils/snapToGrid";

/**
 * Main Menu Bar Component
 * Contains File, Edit, View, Insert, Track, Options, Actions, Help menus
 */
export function MenuBar() {
  const {
    keyboardShortcutProfileId,
    customShortcuts,
    showMixer,
    showMasterTrackInTCP,
    snapEnabled,
    gridSize,
    recentProjects,
    recentActions,
    customActions,
    showVirtualKeyboard,
    showUndoHistory,
  } = useDAWStore(
    useShallow((s) => ({
      keyboardShortcutProfileId: s.keyboardShortcutProfileId,
      customShortcuts: s.customShortcuts,
      showMixer: s.showMixer,
      showMasterTrackInTCP: s.showMasterTrackInTCP,
      snapEnabled: s.snapEnabled,
      gridSize: s.gridSize,
      recentProjects: s.recentProjects,
      recentActions: s.recentActions,
      customActions: s.customActions,
      showVirtualKeyboard: s.showVirtualKeyboard,
      showUndoHistory: s.showUndoHistory,
    })),
  );
  const shortcut = useCallback(
    (actionId: string, fallback: string) => getDisplayEffectiveShortcut(actionId) ?? fallback,
    [customShortcuts, keyboardShortcutProfileId],
  );

  const [isMaximized, setIsMaximized] = useState(false);

  // Query maximize state on mount
  useEffect(() => {
    if (usesNativeWindowChrome) return;
    nativeBridge.isWindowMaximized().then(setIsMaximized);
  }, []);

  const handleMinimize = useCallback(() => {
    nativeBridge.minimizeWindow();
  }, []);

  const handleMaximize = useCallback(async () => {
    const newState = await nativeBridge.maximizeWindow();
    setIsMaximized(newState);
  }, []);

  const handleClose = useCallback(() => {
    nativeBridge.closeWindow();
  }, []);

  const handleDragStart = useCallback((e: React.MouseEvent) => {
    if (usesNativeWindowChrome) return;
    // Only drag from the empty space (not from menus or buttons)
    if ((e.target as HTMLElement).closest("[data-no-drag]")) return;
    if (e.button !== 0) return;
    nativeBridge.startWindowDrag();
  }, []);

  const handleDoubleClick = useCallback(async (e: React.MouseEvent) => {
    if (usesNativeWindowChrome) return;
    if ((e.target as HTMLElement).closest("[data-no-drag]")) return;
    const newState = await nativeBridge.maximizeWindow();
    setIsMaximized(newState);
  }, []);

  // Helper to get just the filename from a full path
  const getFileName = (path: string) => {
    return path.split(/[/\\]/).pop() || path;
  };

  // Keep menu checks and dynamic submenus subscribed without transport ticks.
  useDAWStore(useShallow(s => [s.projectTemplates, s.customToolbars, s.theme,
    s.recordMode, s.rippleMode, s.lockSettings, s.globalLocked, s.moveEnvelopesWithItems,
    s.showRegionMarkerManager, s.showClipProperties, s.showBigClock, s.showRenderQueue,
    s.showRoutingMatrix, s.showMediaExplorer, s.showCrosshair, s.showClipLauncher,
    s.freePositioning, s.showVideoWindow, s.showScriptEditor, s.transport.loopEnabled, s.autoCrossfade]));

  const { item, track, actions } = useMemo(() => {
    const definitions = new Map(getRegisteredActions().map(action => [action.id, action]));
    const rows = (ids: readonly string[], dividerAfter = false): MenuItemProps[] => {
      const result = ids.flatMap((actionId) => {
        const action = definitions.get(actionId);
        return action ? [{ label: action.name, actionId, shortcut: getDisplayEffectiveShortcut(actionId, action) }] : [];
      });
      return result.map((row, index) => ({ ...row, dividerAfter: dividerAfter && index === result.length - 1 }));
    };
    const recent = rows(recentActions.slice(0, 8));
    return {
      item: [
        ...rows(["edit.splitAtCursor", "edit.splitAtSelection", "clip.joinSelectedMidi", "edit.duplicateClips"], true),
        ...rows(["edit.groupClips", "edit.ungroupClips", "edit.muteClips", "edit.toggleClipLock"], true),
        ...rows(["edit.editPitch", "clip.detectSelectedTempo", "edit.normalizeClips", "clip.renderSelectedInPlace"]),
      ],
      track: [
        ...rows(["insert.audioTrack", "insert.midiTrack", "insert.instrumentTrack", "insert.folderTrack"], true),
        ...rows(["track.duplicateSelected", "track.deleteSelected", "insert.bus", "track.openSelectedRouting"], true),
        ...rows(["track.openSelectedPluginBrowser", "track.toggleSelectedFreeze", "track.renderSelectedInPlace"]),
      ],
      actions: [
        ...rows(["view.commandPalette", "view.customActions", "view.toolbarEditor", "view.keyboardShortcuts"], true),
        { label: "Recent Actions", disabled: recent.length === 0, submenu: recent },
      ],
    };
  }, [recentActions, customActions, customShortcuts, keyboardShortcutProfileId]);

  // File menu
  const fileMenuItems: MenuItemProps[] = [
    { label: "Project Tabs", submenu: [
      {label:"New Project Tab",actionId:"file.newTab"}, {label:"Open Project in New Tab…",actionId:"file.openTab"},
      {label:"Close Project Tab",actionId:"file.closeTab"}, {label:"Save Tab Session",actionId:"file.saveTabSession"},
      {label:"Restore Tab Session",actionId:"file.restoreTabSession"},
    ] },
    { label: "Import", submenu: [
      { label: "Audio...", shortcut: shortcut("file.importAudio", "Ctrl+I"), actionId: "file.importAudio"},
      { label: "AAF session…", actionId: "file.importAAF" },
      { label: "MIDI...", shortcut: shortcut("file.importMIDI", "Ctrl+Alt+I"), actionId: "file.importMIDI"},
    ] },
    {
      label: "New Project",
      shortcut: shortcut("file.new", "Ctrl+N"),
      actionId: "file.new",
    },
    {
      label: "Open Project...",
      shortcut: shortcut("file.open", "Ctrl+O"),
      actionId: "file.open",
    },
    {
      label: "Open Recent",
      disabled: recentProjects.length === 0,
      submenu:
        recentProjects.length > 0
          ? [
              ...recentProjects.map((projectPath) => ({
                label: getFileName(projectPath),
                actionId: "file.open",
                parameters: { kind: "recentProject" as const, path: projectPath },
              })),
              {
                label: "Clear Recent Projects",
                actionId: "file.clearRecentProjects",
                dividerAfter: false,
              },
            ]
          : undefined,
      dividerAfter: true,
    },
    {
      label: "Save Project",
      shortcut: shortcut("file.save", "Ctrl+S"),
      actionId: "file.save",
    },
    {
      label: "Save Project As...",
      shortcut: shortcut("file.saveAs", "Ctrl+Shift+S"),
      actionId: "file.saveAs",
    },
    {
      label: "Save New Version",
      actionId: "file.saveNewVersion",
    },
    {
      label: "Save as Template...",
      actionId: "file.saveAsTemplate",
    },
    {
        label: "AI Alternatives & History…",
        actionId: "view.aiHistory",
      },
      {
        label: "Starter Library / Stock Sounds…",
        actionId: "file.starterLibrary",
      },
      {
        label: "New from Template...",
      submenu: (() => {
        const templates = useDAWStore.getState().projectTemplates;
        if (templates.length === 0)
          return [{ label: "(no templates)", disabled: true }];
        return [
          ...templates.map(t => ({
            label: t.name,
            actionId: "file.newFromTemplate",
            parameters: { kind: "template" as const, template: t },
          })),
          {
            label: "Delete Template...",
            submenu: templates.map(t => ({
              label: t.name,
              actionId: "file.deleteTemplate",
              parameters: { kind: "template" as const, template: t },
            })),
          },
        ];
      })(),
      dividerAfter: true,
    },
    {
      label: "Close Project",
      shortcut: shortcut("file.closeProject", "Ctrl+F4"),
      actionId: "file.closeProject",
      dividerAfter: true,
    },
    {
      label: "Project Settings...",
      shortcut: shortcut("file.projectSettings", "Alt+Enter"),
      actionId: "file.projectSettings",
    },
    {
      label: "Render...",
      shortcut: shortcut("file.render", "Ctrl+Alt+R"),
      actionId: "file.render",
    },
    {
      label: "Region Render Matrix...",
      actionId: "file.regionRenderMatrix",
    },
    { label: "Export AAF Session…", actionId: "file.exportAAF" },
    {
      label: "Export Project MIDI...",
      actionId: "file.exportMIDI",
    },
    {
      label: "Clean Project Directory...",
      actionId: "file.cleanProject",
    },
    {
      label: "Batch File Converter...",
      actionId: "file.batchConverter",
    },
    {
      label: "DDP Disc Image Export...",
      actionId: "file.ddpExport",
    },
    {
      label: "Open Project (Safe Mode)...",
      shortcut: shortcut("file.openSafeMode", "Ctrl+Shift+O"),
      actionId: "file.openSafeMode",
    },
    {
      label: "Archive Session...",
      actionId: "file.archiveSession",
    },
    {
      label: "Check Interrupted Session Recovery...",
      actionId: "file.discoverRecovery",
    },
    {
      label: "Project Manager / Media Pool…",
      actionId: "view.mediaPool",
      dividerAfter: true,
    },
    {
      label: "Quit",
      shortcut: shortcut("file.quit", "Ctrl+Q"),
      actionId: "file.quit",
    },
  ];

  // View menu - frontend only
  const viewMenuItems: MenuItemProps[] = [
    { label: "AI Alternatives & History…", actionId: "view.aiHistory" },
    { label: "Stem Results & History…", actionId: "view.stemHistory" },
    { label: "Local Assistant…", actionId: "view.localAssistant" },
    {label:"Navigate Workspace & Clips…",actionId:"view.workspaceNavigator",dividerAfter:true},
    {
      label: "Show Mixer",
      shortcut: shortcut("view.toggleMixer", "Ctrl+M"),
      actionId: "view.toggleMixer",
      checked: showMixer,
    },
    {
      label: "Show Master Track in TCP",
      actionId: "view.toggleMasterTrackTCP",
      checked: showMasterTrackInTCP,
    },
    {
      label: "Show Virtual MIDI Keyboard",
      shortcut: shortcut("view.toggleVirtualKeyboard", "Alt+B"),
      actionId: "view.toggleVirtualKeyboard",
      checked: showVirtualKeyboard,
    },
    {
      label: "Undo History",
      shortcut: shortcut("view.toggleUndoHistory", "Ctrl+Alt+Z"),
      actionId: "view.toggleUndoHistory",
      checked: showUndoHistory,
    },
    {
      label: "Region/Marker Manager",
      actionId: "view.regionMarkerManager",
      checked: useDAWStore.getState().showRegionMarkerManager,
    },
    {
      label: "Clip Properties",
      shortcut: shortcut("view.clipProperties", "F2"),
      actionId: "view.clipProperties",
      checked: useDAWStore.getState().showClipProperties,
    },
    {
      label: "Big Clock",
      actionId: "view.bigClock",
      checked: useDAWStore.getState().showBigClock,
    },
    {
      label: "Render Queue",
      actionId: "view.renderQueue",
      checked: useDAWStore.getState().showRenderQueue,
    },
    {
      label: "Routing Matrix",
      actionId: "view.routingMatrix",
      checked: useDAWStore.getState().showRoutingMatrix,
    },
    { label: "Composition & Expression...", actionId: "view.composition"},
    { label: "Chord Track Lane", actionId: "view.chordTrack", checked: useDAWStore.getState().showChordTrack },
    { label: "Drum Editor & Step Sequencer...", actionId: "view.drumEditor", checked: useDAWStore.getState().showDrumEditor || useDAWStore.getState().showStepSequencer },
    {
      label: "Media Explorer",
      actionId: "view.mediaExplorer",
      checked: useDAWStore.getState().showMediaExplorer,
    },
    {
      label: "Crosshair Cursor",
      actionId: "view.toggleCrosshair",
      checked: useDAWStore.getState().showCrosshair,
    },
    {
      label: "Clip Launcher (Session View)",
      actionId: "view.clipLauncher",
      checked: useDAWStore.getState().showClipLauncher,
    },
    {
      label: "Free Item Positioning — unavailable",
      disabled: true,
    },
    ...[{ label: "Dialogue & Dubbing…", actionId: "view.production.dialogue" }, { label: "Speech & Voices…", actionId: "view.production.lyrics" }, { label: "Project Versions & Review…", actionId: "view.production.versions" }, { label: "Score Exchange…", actionId: "view.production.score" }, { label: "Video & Export…", actionId: "view.production.delivery" }],
    {
      label: "Video Window",
      actionId: "view.videoWindow",
      checked: useDAWStore.getState().showVideoWindow,
    },
    {
      label: "Script Editor",
      actionId: "view.scriptEditor",
      checked: useDAWStore.getState().showScriptEditor,
    },
    {
      label: "Toolbar Editor...",
      actionId: "view.toolbarEditor",
    },
    {
      label: "Metering",
      submenu: [
        {
          label: "Loudness Meter (LUFS) — unavailable",
          disabled: true,
        },
        {
          label: "Phase Correlation — unavailable",
          disabled: true,
        },
      ],
    },
    {
      label: "Toolbars",
      submenu: (() => {
        const toolbars = useDAWStore.getState().customToolbars;
        if (toolbars.length === 0)
          return [{ label: "(no custom toolbars)", disabled: true }];
        return toolbars.map((t) => ({
          label: t.name,
          checked: t.visible,
          actionId: "view.customToolbar",
          parameters: { kind: "toolbar" as const, id: t.id },
        }));
      })(),
      dividerAfter: true,
    },
    {
      label: "Audio Settings...",
      actionId: "file.settings",
    },
    {
      label: "Render...",
      shortcut: shortcut("file.render", "Ctrl+Alt+R"),
      actionId: "file.render",
    },
    {
      label: "Region Render Matrix...",
      actionId: "file.regionRenderMatrix",
      dividerAfter: true,
    },
    {
      label: "Zoom In",
      shortcut: shortcut("view.zoomIn", "+"),
      actionId: "view.zoomIn",
    },
    {
      label: "Zoom Out",
      shortcut: shortcut("view.zoomOut", "-"),
      actionId: "view.zoomOut",
    },
    {
      label: "Zoom to Full Project",
      shortcut: shortcut("view.zoomToFit", "Ctrl+0"),
      actionId: "view.zoomToFit",
      targetContext: { kind: "timeline" },
      dividerAfter: true,
    },
    {
      label: "Loop Enabled",
      shortcut: shortcut("transport.loop", "L"),
      actionId: "transport.loop",
      checked: useDAWStore.getState().transport.loopEnabled,
    },
    {
      label: "Set Loop to Selection",
      shortcut: shortcut("view.setLoopToSelection", "Ctrl+L"),
      actionId: "view.setLoopToSelection",
      dividerAfter: true,
    },
    {
      label: "Snap Enabled",
      actionId: "view.toggleSnap",
      checked: snapEnabled,
    },
    {
      label: "Auto-Crossfade",
      actionId: "view.toggleAutoCrossfade",
      checked: useDAWStore.getState().autoCrossfade,
      dividerAfter: true,
    },
    {
      label: "Screensets",
      submenu: [
        {
          label: "Save Screenset 1",
          shortcut: shortcut("view.saveScreenset1", "Ctrl+Shift+1"),
          actionId: "view.saveScreenset1",
        },
        {
          label: "Save Screenset 2",
          shortcut: shortcut("view.saveScreenset2", "Ctrl+Shift+2"),
          actionId: "view.saveScreenset2",
        },
        {
          label: "Save Screenset 3",
          shortcut: shortcut("view.saveScreenset3", "Ctrl+Shift+3"),
          actionId: "view.saveScreenset3",
        },
        {
          label: "Load Screenset 1",
          shortcut: shortcut("view.loadScreenset1", "Ctrl+1"),
          actionId: "view.loadScreenset1",
        },
      ],
    },
    {
      label: "Grid Type",
      submenu: GRID_TYPE_MODE_OPTIONS.map((option) => ({
        label: option.label,
        actionId: `view.gridType.${option.value.replace(/_/g, "-")}`,
        checked: gridSize === option.value,
      })),
    },
  ];

  // Insert menu - add tracks
  const insertMenuItems: MenuItemProps[] = [
    {
      label: "Media file...",
      shortcut: shortcut("insert.mediaFile", "Insert"),
      actionId: "insert.mediaFile",
    },
    {
      label: "Text to Speech…",
      actionId: "view.production.lyrics",
      dividerAfter: true,
    },
    {
      label: "New Audio Track",
      shortcut: shortcut("insert.audioTrack", "Ctrl+T"),
      actionId: "insert.audioTrack",
    },
    {
      label: "New MIDI Track",
      shortcut: shortcut("insert.midiTrack", "Ctrl+Shift+T"),
      actionId: "insert.midiTrack",
    },
    {
      label: "Virtual Instrument on New Track...",
      actionId: "insert.instrumentTrack",
      dividerAfter: true,
    },
    {
      label: "New AI Track",
      shortcut: shortcut("insert.aiTrack", "Ctrl+Alt+T"),
      actionId: "insert.aiTrack",
    },
    {
      label: "New Bus/Group Track",
      actionId: "insert.busTrack",
    },
    {
      label: "Create Bus from Selected Tracks",
      actionId: "insert.bus",
    },
    {
      label: "Insert Multiple Tracks...",
      actionId: "insert.multipleTracks",
    },
    {
      label: "Empty Item (Silent)",
      actionId: "insert.emptyItem",
    },
    {
      label: "Empty MIDI Clip",
      actionId: "insert.emptyMidiClip",
      dividerAfter: true,
    },
    {
      label: "Marker at Playhead",
      shortcut: shortcut("insert.marker", "M"),
      actionId: "insert.marker",
    },
    {
      label: "Marker with name...",
      shortcut: shortcut("insert.markerNamed", "Shift+M"),
      actionId: "insert.markerNamed",
    },
    {
      label: "Region from selection",
      shortcut: shortcut("insert.regionFromSelection", "Shift+R"),
      actionId: "insert.regionFromSelection",
      dividerAfter: true,
    },
    {
      label: "Track Spacer Below",
      actionId: "insert.trackSpacer",
    },
  ];

  // Options menu - record mode, ripple editing, etc.
  const {
    recordMode,
    rippleMode,
    lockSettings,
    globalLocked,
    moveEnvelopesWithItems,
  } = useDAWStore.getState();
  const optionsMenuItems: MenuItemProps[] = [
    { label: "Custom Actions...", actionId: "view.customActions" },
    {
      label: "Keyboard, Mouse & Trackpad…",
      actionId: "view.keyboardShortcuts",
      dividerAfter: true,
    },
    { label: "Metronome Settings…", actionId: "transport.metronomeSettings" },
    {
      label: "Record Mode",
      submenu: [
        {
          label: "Normal",
          checked: recordMode === "normal",
          actionId: "options.recordNormal",
        },
        {
          label: "Overdub (Layer)",
          checked: recordMode === "overdub",
          actionId: "options.recordOverdub",
        },
        {
          label: "Replace",
          checked: recordMode === "replace",
          actionId: "options.recordReplace",
        },
      ],
    },
    {
      label: "MIDI Panic",
      shortcut: shortcut("midi.panic", "Ctrl+Alt+P"),
      actionId: "midi.panic",
    },
    {
      label: "Ripple Editing",
      submenu: [
        {
          label: "Off",
          checked: rippleMode === "off",
          actionId: "options.rippleOff",
        },
        {
          label: "Per Track",
          checked: rippleMode === "per_track",
          actionId: "options.ripplePerTrack",
        },
        {
          label: "All Tracks",
          checked: rippleMode === "all_tracks",
          actionId: "options.rippleAllTracks",
        },
      ],
      dividerAfter: true,
    },
    {
      label: "Locking",
      submenu: [
        {
          label: "Global Lock",
          checked: globalLocked,
          actionId: "options.toggleGlobalLock",
        },
        {
          label: "Lock Items",
          checked: lockSettings.items,
          actionId: "options.toggleItemLock",
        },
        {
          label: "Lock Envelopes",
          checked: lockSettings.envelopes,
          actionId: "options.toggleEnvelopeLock",
        },
        {
          label: "Lock Time Selection",
          checked: lockSettings.timeSelection,
          actionId: "options.toggleTimeSelectionLock",
        },
      ],
    },
    {
      label: "Move Envelopes with Items",
      checked: moveEnvelopesWithItems,
      actionId: "options.moveEnvelopesWithItems",
      dividerAfter: true,
    },
    {
      label: "Theme",
      submenu: (() => {
        const currentTheme = useDAWStore.getState().theme;
        return [
          ...THEME_PRESETS.map((preset) => ({
            label: preset.label,
            checked: currentTheme === preset.name,
            actionId: THEME_ACTION_IDS[preset.name],
          })),
          {
            label: "Theme Editor...",
            actionId: "view.themeEditor",
            dividerAfter: false,
          },
        ];
      })(),
      dividerAfter: true,
    },
    {
      label: "Timecode / Sync Settings...",
      actionId: "options.timecodeSettings",
    },
    {
      label: "Preferences...",
      shortcut: shortcut("options.preferences", "Ctrl+,"),
      actionId: "options.preferences",
    },
  ];

  // Help menu
  const helpMenuItems: MenuItemProps[] = [
      { label: "Starter Library / Stock Sounds…", actionId: "file.starterLibrary" },
    {
      label: "Getting Started Guide",
      actionId: "help.gettingStarted",
    },
    {
      label: "Help Reference",
      shortcut: shortcut("help.contextualHelp", "F1"),
      actionId: "help.contextualHelp",
      dividerAfter: true,
    },
    {
      label: "Keyboard, Mouse & Trackpad…",
      actionId: "view.keyboardShortcuts",
    },
    {
      label: "Check for Updates...",
      actionId: "help.checkForUpdates",
    },
    {
      label: "Command Palette",
      shortcut: shortcut("view.commandPalette", "Ctrl+Shift+P"),
      actionId: "view.commandPalette",
      dividerAfter: true,
    },
    {
      label: "About OpenStudio",
      actionId: "help.about",
    },
  ];

  return (
    <div
      className="h-8 bg-daw-darker border-b border-daw-border flex items-center text-sm shrink-0 relative z-[9999] select-none"
    >
      {/* App icon + Menus (no-drag so clicks work normally) */}
      <div
        className={`flex items-center shrink-0 ${usesNativeWindowChrome ? "px-2" : ""}`}
        data-no-drag
        role="menubar"
        aria-label="Main menu"
      >
        {!usesNativeWindowChrome && (
          <img src="./icon-32x32.png" width="16" height="16" alt="OpenStudio" className="w-4 h-4 mx-2" />
        )}
        <MenuDropdown label="File" items={fileMenuItems} />
        <EditMenu />
        <MenuDropdown label="View" items={viewMenuItems} />
        <MenuDropdown label="Insert" items={insertMenuItems} />
        <MenuDropdown label="Item" items={item} />
        <MenuDropdown label="Track" items={track} />
        <MenuDropdown label="Options" items={optionsMenuItems} />
        <MenuDropdown label="Actions" items={actions} />
        <MenuDropdown label="Help" items={helpMenuItems} />
      </div>

      <div className="flex-1 min-w-0 h-full"
        data-testid={usesNativeWindowChrome ? undefined : "window-drag-region"}
        onMouseDown={usesNativeWindowChrome ? undefined : handleDragStart}
        onDoubleClick={usesNativeWindowChrome ? undefined : handleDoubleClick}
      />
      <div className="flex min-w-0 items-center px-2 sm:px-3" data-no-drag>
        <AudioDeviceStatus onOpen={() => executeAvailableRegisteredAction("file.settings")} />
      </div>

      {!usesNativeWindowChrome && (
        <>
          {/* Window controls */}
          <div
            className="flex items-center shrink-0 h-full"
            data-no-drag
            role="group"
            aria-label="Window controls"
          >
            <button
              onClick={handleMinimize}
              className="h-full px-3.5 flex items-center justify-center text-neutral-400 hover:bg-neutral-700/60 hover:text-white transition-colors"
              title="Minimize"
              aria-label="Minimize window"
            >
              <Minus size={14} />
            </button>
            <button
              onClick={handleMaximize}
              className="h-full px-3.5 flex items-center justify-center text-neutral-400 hover:bg-neutral-700/60 hover:text-white transition-colors"
              title={isMaximized ? "Restore" : "Maximize"}
              aria-label={isMaximized ? "Restore window" : "Maximize window"}
            >
              {isMaximized ? <Copy size={12} /> : <Square size={12} />}
            </button>
            <button
              onClick={handleClose}
              className="h-full px-3.5 flex items-center justify-center text-neutral-400 hover:bg-red-600 hover:text-white transition-colors"
              title="Close"
              aria-label="Close window"
            >
              <X size={14} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
