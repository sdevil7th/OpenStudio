import { appDialogs } from "../services/appDialogs";
import { useState, useRef, useEffect, useCallback } from "react";
import { Play, Trash2, Save, FolderOpen, RefreshCw } from "lucide-react";
import { useDAWStore } from "../store/useDAWStore";
import { useShallow } from "zustand/shallow";
import { Button, Modal } from "./ui";
import { nativeBridge } from "../services/NativeBridge";
import {
  registerScopedActionExecutor,
  type ScopedActionExecutor,
} from "../store/actionRegistry";
import { matchesActionShortcut } from "../utils/globalShortcutDispatcher";
import { shouldPreserveEditableShortcut } from "../utils/shortcutContext";

interface NativeScript {
  name: string;
  filePath: string;
  description: string;
  isStock: boolean;
}

const SCRIPT_EDITOR_ACTION_IDS = [
  "script.runCurrent",
  "script.saveCurrent",
  "script.clearConsole",
  "script.refreshFiles",
  "script.openFolder",
  "script.showEditorTab",
  "script.showFilesTab",
] as const;

export function ScriptEditor() {
  const { showScriptEditor, scriptConsoleOutput, userScripts } = useDAWStore(useShallow((s) => ({
    showScriptEditor: s.showScriptEditor,
    scriptConsoleOutput: s.scriptConsoleOutput,
    userScripts: s.userScripts,
  })));

  const [code, setCode] = useState(
    "-- OpenStudio Lua Script\n-- API: openstudio.play(), openstudio.stop(), openstudio.getTempo(), openstudio.setTempo(bpm)\n-- openstudio.addTrack(), openstudio.removeTrack(id), openstudio.setTrackVolume(id, db)\n-- openstudio.print(msg) outputs to this console\n\nopenstudio.print('Hello from OpenStudio!')\nopenstudio.print('Tempo: ' .. openstudio.getTempo() .. ' BPM')\n",
  );
  const [selectedScriptId, setSelectedScriptId] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [nativeScripts, setNativeScripts] = useState<NativeScript[]>([]);
  const [activeTab, setActiveTab] = useState<"editor" | "files">("editor");
  const consoleEndRef = useRef<HTMLDivElement>(null);
  const actionExecutorRef = useRef<ScopedActionExecutor>(() => "unmatched");

  const [showLibrary, setShowLibrary] = useState(false);

  useEffect(() => {
    consoleEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [scriptConsoleOutput]);

  const loadNativeScripts = useCallback(async () => {
    try {
      const scripts = await nativeBridge.listScripts();
      setNativeScripts(scripts);
    } catch {
      // Ignore — backend may not support listScripts yet
    }
  }, []);

  useEffect(() => {
    if (showScriptEditor) {
      loadNativeScripts();
    }
  }, [showScriptEditor, loadNativeScripts]);

  const handleRun = async () => {
    setIsRunning(true);
    useDAWStore.getState().appendScriptConsole("--- Running script ---");
    try {
      await useDAWStore.getState().executeScript(code);
    } finally {
      setIsRunning(false);
    }
  };

  const handleRunFile = async (filePath: string) => {
    setIsRunning(true);
    useDAWStore.getState().appendScriptConsole(`--- Running: ${filePath.split(/[\\/]/).pop()} ---`);
    try {
      const result = await nativeBridge.loadScriptFile(filePath);
      if (result.result) useDAWStore.getState().appendScriptConsole(`> ${result.result}`);
      if (result.error) useDAWStore.getState().appendScriptConsole(`Error: ${result.error}`);
    } catch (err) {
      useDAWStore.getState().appendScriptConsole(`Error: ${err}`);
    }
    setIsRunning(false);
  };

  const handleSave = async () => {
    const name = (await appDialogs.prompt("Script name:", "My Script"))?.trim();
    if (name) {
      useDAWStore.getState().addUserScript(name, code);
    }
  };

  const handleDeleteScript = async (id: string, name: string) => {
    if (!await appDialogs.confirm(`Delete the saved script “${name}”?`)) return;
    useDAWStore.getState().removeUserScript(id);
    if (selectedScriptId === id) setSelectedScriptId(null);
  };

  const handleLoadScript = (scriptId: string) => {
    const script = userScripts.find((s) => s.id === scriptId);
    if (script) {
      setCode(script.code);
      setSelectedScriptId(scriptId);
      setShowLibrary(false);
    }
  };

  const handleOpenScriptsFolder = async () => {
    try {
      const dir = await nativeBridge.getScriptDirectory();
      if (dir) {
        await nativeBridge.openFileExternal(dir);
      }
    } catch {
      // Ignore
    }
  };

  actionExecutorRef.current = (actionId) => {
    if (actionId === "script.runCurrent") {
      if (isRunning) return "claimed_noop";
      void handleRun();
      return "handled";
    }
    if (actionId === "script.saveCurrent") {
      handleSave();
      return "handled";
    }
    if (actionId === "script.clearConsole") {
      useDAWStore.getState().clearScriptConsole();
      return "handled";
    }
    if (actionId === "script.refreshFiles") {
      void loadNativeScripts();
      return "handled";
    }
    if (actionId === "script.openFolder") {
      void handleOpenScriptsFolder();
      return "handled";
    }
    if (actionId === "script.showEditorTab") {
      setActiveTab("editor");
      setShowLibrary(true);
      return "handled";
    }
    if (actionId === "script.showFilesTab") {
      setActiveTab("files");
      setShowLibrary(true);
      return "handled";
    }
    return "unmatched";
  };

  useEffect(() => {
    if (!showScriptEditor) return undefined;
    return registerScopedActionExecutor(
      { kind: "modal" },
      (actionId) => actionExecutorRef.current(actionId),
      SCRIPT_EDITOR_ACTION_IDS,
    );
  }, [showScriptEditor]);

  if (!showScriptEditor) return null;

  return (
    <Modal
      title="Script Editor (Lua)"
      isOpen={showScriptEditor}
      size="workspace"
      fullHeight
      className="h-[90dvh]"
      onClose={() => useDAWStore.getState().toggleScriptEditor()}
      closeOnOverlayClick={false}
    >
      <div className="flex flex-wrap items-center gap-1 border-b border-daw-border-light bg-daw-lighter px-2 py-1">
        <Button
          variant="secondary"
          className="mr-auto text-xs! md:hidden!"
          size="sm"
          aria-expanded={showLibrary}
          aria-controls="script-library"
          onClick={() => setShowLibrary((open) => !open)}
        >
          Scripts
        </Button>
        <Button variant="primary" size="sm" className="gap-1 text-xs!" onClick={handleRun} disabled={isRunning}>
          <Play size={14} /> {isRunning ? "Running..." : "Run"}
        </Button>
        <Button variant="secondary" size="sm" className="gap-1 text-xs!" onClick={handleSave}>
          <Save size={14} /> Save
        </Button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div
          id="script-library"
          className={`${showLibrary ? "flex" : "hidden"} h-2/5 shrink-0 overflow-y-auto flex-col border-b border-daw-border-light bg-daw-panel md:flex md:h-auto md:w-[min(32%,18rem)] md:border-r md:border-b-0`}
        >
          {/* Sidebar tabs */}
          <div className="flex border-b border-daw-border-light">
            <button
              className={`flex-1 border-b-2 text-xs py-1 ${activeTab === "editor" ? "text-daw-text bg-daw-lighter border-daw-accent" : "border-transparent text-daw-text-muted hover:text-daw-text"}`}
              aria-pressed={activeTab === "editor"}
              onClick={() => setActiveTab("editor")}
            >
              My Scripts
            </button>
            <button
              className={`flex-1 border-b-2 text-xs py-1 ${activeTab === "files" ? "text-daw-text bg-daw-lighter border-daw-accent" : "border-transparent text-daw-text-muted hover:text-daw-text"}`}
              aria-pressed={activeTab === "files"}
              onClick={() => setActiveTab("files")}
            >
              Lua Files
            </button>
          </div>

          {activeTab === "editor" ? (
            <>
              <div className="min-h-12 flex-1 overflow-y-auto">
                {userScripts.length === 0 ? (
                  <div className="text-xs text-daw-text-muted text-center wrap-anywhere p-2">No saved scripts</div>
                ) : (
                  userScripts.map((script) => (
                    <div
                      key={script.id}
                      className="flex items-center gap-1 px-2 py-1 text-xs text-daw-text hover:bg-daw-lighter"
                    >
                      <button
                        title={script.name}
                        aria-pressed={selectedScriptId === script.id}
                        className="min-w-0 flex-1 truncate rounded px-1 py-1 text-left aria-pressed:bg-daw-selection"
                        onClick={() => handleLoadScript(script.id)}
                      >
                        {script.name}
                      </button>
                      <Button
                        variant="ghost" className="text-daw-text-muted! hover:text-daw-text!"
                        size="icon-sm"
                        aria-label={`Delete ${script.name}`}
                        title={`Delete ${script.name}`}
                        onClick={() => void handleDeleteScript(script.id, script.name)}
                      >
                        <Trash2 size={14} />
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </>
          ) : (
            <>
              <div className="flex items-center justify-between px-2 py-1 border-b border-daw-border-light">
                <span className="text-xs text-daw-text-muted uppercase">Available</span>
                <div className="flex gap-0.5">
                  <Button variant="ghost" className="text-daw-text-muted! hover:text-daw-text!" size="icon-sm" onClick={loadNativeScripts} aria-label="Refresh" title="Refresh">
                    <RefreshCw size={14} />
                  </Button>
                  <Button variant="ghost" className="text-daw-text-muted! hover:text-daw-text!" size="icon-sm" onClick={handleOpenScriptsFolder} aria-label="Open Scripts Folder" title="Open Scripts Folder">
                    <FolderOpen size={14} />
                  </Button>
                </div>
              </div>
              <div className="min-h-12 flex-1 overflow-y-auto">
                {nativeScripts.length === 0 ? (
                  <div className="text-xs text-daw-text-muted text-center wrap-anywhere p-2">
                    No .lua scripts found.
                    <br />
                    Place scripts in Documents/OpenStudio/Scripts/
                  </div>
                ) : (
                  nativeScripts.map((script) => (
                    <button
                      key={script.filePath}
                      disabled={isRunning}
                      aria-label={`Run ${script.name}`}
                      className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left text-xs text-daw-text hover:bg-daw-lighter"
                      onClick={() => handleRunFile(script.filePath)}
                      title={script.description || script.filePath}
                    >
                      <span className="flex flex-col min-w-0">
                        <span className="truncate">
                          {script.isStock && (
                            <span className="text-xs text-daw-text mr-1">STOCK</span>
                          )}
                          {script.name}
                        </span>
                        {script.description && (
                          <span className="text-xs text-daw-text-muted truncate">{script.description}</span>
                        )}
                      </span>
                      <Play size={14} className="shrink-0" />
                    </button>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        {/* Editor + Console */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Code editor */}
          <div className="flex-1 min-h-0">
            <textarea
              aria-label="Lua code"
              wrap="off"
              className="block h-full w-full resize-none border-none bg-daw-dark p-2 font-mono text-xs text-daw-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-daw-accent"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              spellCheck={false}
              placeholder="Write your Lua script here..."
              onKeyDown={(e) => {
                // Text controls retain native editing ownership in the global
                // dispatcher, so route this editor-owned chord locally through
                // the same profile/custom-binding resolver.
                const matchedActionId = SCRIPT_EDITOR_ACTION_IDS.find((actionId) => (
                  matchesActionShortcut(e.nativeEvent, actionId)
                ));
                if (
                  matchedActionId
                  && !shouldPreserveEditableShortcut(e.nativeEvent, true)
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  actionExecutorRef.current(matchedActionId);
                  return;
                }
                // Tab inserts 2 spaces
                if (e.key === "Tab" && !e.shiftKey) {
                  e.preventDefault();
                  const target = e.target as HTMLTextAreaElement;
                  const start = target.selectionStart;
                  const end = target.selectionEnd;
                  setCode(code.substring(0, start) + "  " + code.substring(end));
                  setTimeout(() => {
                    target.selectionStart = target.selectionEnd = start + 2;
                  }, 0);
                }
              }}
            />
          </div>

          {/* Console output */}
          <div className="h-[30%] min-h-12 bg-daw-dark border-t border-daw-border-light flex flex-col shrink-0">
            <div className="flex items-center justify-between px-2 py-0.5 bg-daw-lighter border-b border-daw-border-light">
              <span className="text-xs text-daw-text-muted uppercase">Console Output</span>
              <Button
                variant="ghost" className="text-daw-text-muted! hover:text-daw-text!"
                size="icon-sm"
                onClick={() => useDAWStore.getState().clearScriptConsole()}
                aria-label="Clear Console"
                title="Clear Console"
              >
                <Trash2 size={14} />
              </Button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 font-mono text-xs wrap-anywhere">
              {scriptConsoleOutput.map((line, i) => (
                <div
                  key={i}
                  className={`${
                    line.startsWith("Error") ? "border-l-2 border-daw-record pl-2 font-semibold text-daw-text" : line.startsWith("---") ? "text-daw-text-muted" : "text-daw-text"
                  }`}
                >
                  {line}
                </div>
              ))}
              <div ref={consoleEndRef} />
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
