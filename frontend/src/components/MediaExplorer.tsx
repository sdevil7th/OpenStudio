import { useState, useEffect, useCallback, useRef } from "react";
import {
  Folder,
  File,
  Music,
  Play,
  Square,
  ArrowUp,
  Search,
  Clock,
  X,
  ChevronRight,
} from "lucide-react";
import { nativeBridge } from "../services/NativeBridge";
import { emptyMediaPreview, MediaPreviewController } from "../services/mediaPreview";
import { getProjectEpoch } from "../utils/projectLifetime";
import { MediaPreviewControls } from "./MediaPreviewControls";
import { useDAWStore } from "../store/useDAWStore";
import { useShallow } from "zustand/shallow";
import { Button, Input } from "./ui";
import { registerScopedActionExecutor } from "../store/actionRegistry";
import {
  activateShortcutContext,
  getActiveShortcutContext,
  registerShortcutSurface,
} from "../utils/shortcutContext";

interface FileEntry {
  name: string;
  path: string;
  size: number;
  isDirectory: boolean;
  format: string;
  duration: number;
  sampleRate: number;
  numChannels: number;
}

interface MediaExplorerProps {
  isVisible: boolean;
  onClose: () => void;
}

function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return "";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 100);
  return `${m}:${s.toString().padStart(2, "0")}.${ms.toString().padStart(2, "0")}`;
}

function formatSize(bytes: number): string {
  if (bytes === 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const AUDIO_EXTENSIONS = new Set(["wav", "mp3", "ogg", "flac", "aiff", "aif", "m4a", "wma"]);

export function MediaExplorer({ isVisible, onClose }: MediaExplorerProps) {
  const {
    mediaExplorerPath,
    setMediaExplorerPath,
    mediaExplorerRecentPaths,
    addMediaExplorerRecentPath,
  } = useDAWStore(useShallow((s) => ({
    mediaExplorerPath: s.mediaExplorerPath,
    setMediaExplorerPath: s.setMediaExplorerPath,
    mediaExplorerRecentPaths: s.mediaExplorerRecentPaths,
    addMediaExplorerRecentPath: s.addMediaExplorerRecentPath,
  })));

  const [files, setFiles] = useState<FileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState("");
  const [preview, setPreview] = useState({ ...emptyMediaPreview });
  const previewController = useRef<MediaPreviewController | null>(null);
  const directoryRequest = useRef(0);
  const loadedPath = useRef<string | null>(null);
  const [browseError, setBrowseError] = useState("");
  const [showRecent, setShowRecent] = useState(false);
  const [, setDraggedFile] = useState<FileEntry | null>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const browserActionExecutorRef = useRef<(actionId: string) => "handled" | "claimed_noop" | "unmatched">(
    () => "unmatched",
  );

  useEffect(() => {
    if (!isVisible) return;
    const controller = new MediaPreviewController(nativeBridge, setPreview);
    previewController.current = controller;
    setPreview({ ...emptyMediaPreview });
    let projectEpoch = getProjectEpoch();
    const timer = window.setInterval(() => {
      if (projectEpoch !== getProjectEpoch()) {
        projectEpoch = getProjectEpoch();
        void controller.stop();
      } else void controller.poll();
    }, 200);
    const stopOnLeave = () => { void controller.stop(); };
    window.addEventListener("pagehide", stopOnLeave);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", stopOnLeave);
      controller.dispose();
      previewController.current = null;
      ++directoryRequest.current;
      loadedPath.current = null;
    };
  }, [isVisible]);

  const loadDirectory = useCallback(
    async (path: string) => {
      if (!path) return;
      const request = ++directoryRequest.current;
      loadedPath.current = path;
      void previewController.current?.stop();
      setLoading(true);
      setBrowseError("");
      try {
        const entries = await nativeBridge.browseDirectory(path);
        if (request !== directoryRequest.current) return;
        setFiles(entries.filter((entry) => entry.isDirectory || !entry.name.toLowerCase().endsWith(".ospeaks")));
        setMediaExplorerPath(path);
        addMediaExplorerRecentPath(path);
      } catch (err) {
        if (request !== directoryRequest.current) return;
        console.error("[MediaExplorer] Failed to browse:", err);
        setFiles([]);
        setBrowseError("Could not open this folder. Choose another location or try again.");
      } finally {
        if (request === directoryRequest.current) setLoading(false);
      }
    },
    [setMediaExplorerPath, addMediaExplorerRecentPath],
  );

  // Empty folders are valid results, not a reason to fetch forever. Discard
  // results from a superseded navigation or a panel that has already closed.
  useEffect(() => {
    let cancelled = false;
    if (isVisible && !mediaExplorerPath) {
      nativeBridge.getHomeDirectory().then((home) => {
        if (!cancelled) void loadDirectory(home);
      }).catch(() => { if (!cancelled) setBrowseError("Could not open your home folder."); });
    } else if (isVisible && mediaExplorerPath && loadedPath.current !== mediaExplorerPath) {
      void loadDirectory(mediaExplorerPath);
    }
    return () => { cancelled = true; };
  }, [isVisible, mediaExplorerPath, loadDirectory]);

  const handleNavigateUp = () => {
    if (!mediaExplorerPath) return;
    const parent = mediaExplorerPath.replace(/[/\\][^/\\]*$/, "");
    if (parent && parent !== mediaExplorerPath) {
      loadDirectory(parent);
    }
  };

  browserActionExecutorRef.current = (actionId) => {
    if (actionId === "browser.close") {
      onClose();
      return "handled";
    }
    if (actionId === "browser.mediaNavigateUp") {
      if (!mediaExplorerPath) return "claimed_noop";
      handleNavigateUp();
      return "handled";
    }
    if (actionId === "browser.mediaToggleRecent") {
      setShowRecent((visible) => !visible);
      return "handled";
    }
    if (actionId === "browser.mediaFocusFilter") {
      filterInputRef.current?.focus();
      filterInputRef.current?.select();
      return filterInputRef.current ? "handled" : "claimed_noop";
    }
    return "unmatched";
  };

  useEffect(() => {
    if (!isVisible) return undefined;
    const context = { kind: "browser" } as const;
    const fallback = getActiveShortcutContext();
    const unregisterSurface = registerShortcutSurface(context, () => "unmatched", fallback);
    const unregisterActions = registerScopedActionExecutor(
      context,
      (actionId) => browserActionExecutorRef.current(actionId),
      [
        "browser.close",
        "browser.mediaNavigateUp",
        "browser.mediaToggleRecent",
        "browser.mediaFocusFilter",
      ],
    );
    return () => {
      unregisterActions();
      unregisterSurface();
    };
  }, [isVisible]);

  const handleEntryClick = (entry: FileEntry) => {
    if (entry.isDirectory) {
      loadDirectory(entry.path);
    }
  };

  const handleEntryDoubleClick = (entry: FileEntry) => {
    if (!entry.isDirectory && AUDIO_EXTENSIONS.has(entry.format)) {
      // Import to selected track at playhead
      const state = useDAWStore.getState();
      const trackId = state.selectedTrackIds[0] ?? state.selectedTrackId
        ?? state.tracks.find(t => t.type === "audio" && !t.frozen && !t.linkedVideoOwner)?.id;
      if (!trackId) {
        state.showToast("Choose an editable audio track for this file.", "info");
        return;
      }
      void previewController.current?.stop();
      void state.importMedia(entry.path, trackId, state.transport.currentTime)
        .catch(error => state.showToast(error instanceof Error ? error.message : "Audio import failed.", "error"));
    }
  };

  const handlePreview = (entry: FileEntry, e: React.MouseEvent) => {
    e.stopPropagation();
    if (preview.path === entry.path && (preview.state === "playing" || preview.state === "loading")) {
      void previewController.current?.stop();
    } else {
      void previewController.current?.start(entry.path);
    }
  };

  const handleDragStart = (entry: FileEntry, e: React.DragEvent) => {
    if (entry.isDirectory) return;
    setDraggedFile(entry);
    e.dataTransfer.setData("text/plain", entry.path);
    e.dataTransfer.setData("application/x-media-explorer-file", JSON.stringify(entry));
    e.dataTransfer.effectAllowed = "copy";
  };

  const filteredFiles = files.filter((f) => {
    if (!filter) return true;
    return f.name.toLowerCase().includes(filter.toLowerCase());
  });

  // Sort: directories first, then by name
  const sortedFiles = [...filteredFiles].sort((a, b) => {
    if (a.isDirectory && !b.isDirectory) return -1;
    if (!a.isDirectory && b.isDirectory) return 1;
    return a.name.localeCompare(b.name);
  });

  if (!isVisible) return null;

  const currentDir = mediaExplorerPath
    ? mediaExplorerPath.split(/[/\\]/).pop() || mediaExplorerPath
    : "Media Explorer";

  return (
    <div
      className="w-[260px] bg-neutral-900 border-r border-neutral-700 flex flex-col shrink-0 h-full overflow-x-hidden overflow-y-auto"
      onPointerDownCapture={() => activateShortcutContext({ kind: "browser" })}
      onContextMenuCapture={() => activateShortcutContext({ kind: "browser" })}
      onFocusCapture={() => activateShortcutContext({ kind: "browser" })}
      data-shortcut-context="browser"
    >
      {/* Header */}
      <div className="h-6 bg-neutral-800 border-b border-neutral-700 flex items-center justify-between px-2 shrink-0">
        <span className="text-[9px] font-semibold text-neutral-400 uppercase tracking-wider">
          Media Explorer
        </span>
        <Button variant="ghost" size="icon-sm" onClick={onClose} title="Close" aria-label="Close Media Explorer">
          <X size={12} />
        </Button>
      </div>

      {/* Path bar */}
      <Button variant="ghost" onClick={() => { void previewController.current?.stop(); useDAWStore.getState().toggleStarterLibrary(); }}>Starter Library…</Button>
      <div className="flex items-center gap-1 px-1 py-1 bg-neutral-850 border-b border-neutral-700 shrink-0">
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={handleNavigateUp}
          title="Go up"
        >
          <ArrowUp size={12} />
        </Button>
        <button type="button" aria-label="Recent media folders" aria-expanded={showRecent}
          className="flex-1 text-[9px] text-neutral-300 truncate cursor-pointer hover:text-white px-1 py-0.5 rounded bg-neutral-800"
          title={mediaExplorerPath}
          onClick={() => setShowRecent(!showRecent)}
        >
          {currentDir}
          <ChevronRight size={8} className="inline ml-1 opacity-50" />
        </button>
      </div>

      {/* Recent paths dropdown */}
      {showRecent && mediaExplorerRecentPaths.length > 0 && (
        <div className="bg-neutral-800 border-b border-neutral-700 max-h-[120px] overflow-y-auto shrink-0">
          <div className="flex items-center gap-1 px-2 py-1 text-[8px] text-neutral-500 uppercase">
            <Clock size={8} /> Recent
          </div>
          {mediaExplorerRecentPaths.map((p) => (
            <div
              key={p}
              className="text-[9px] text-neutral-400 px-2 py-1 cursor-pointer hover:bg-neutral-700 hover:text-white truncate"
              onClick={() => {
                loadDirectory(p);
                setShowRecent(false);
              }}
              title={p}
            >
              {p}
            </div>
          ))}
        </div>
      )}

      {/* Search/Filter */}
      <div className="px-1 py-1 shrink-0">
        <div className="relative">
          <Search
            size={10}
            className="absolute left-1.5 top-1/2 -translate-y-1/2 text-neutral-500"
          />
          <Input
            ref={filterInputRef}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter files..."
            aria-label="Filter media files"
            className="pl-5 h-5 text-[9px]"
          />
        </div>
      </div>

      {/* File list */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden min-h-24">
        {browseError ? <p role="alert" className="p-2 text-xs text-orange-300">{browseError}</p> : loading ? (
          <div className="text-[9px] text-neutral-500 text-center py-4">
            Loading...
          </div>
        ) : sortedFiles.length === 0 ? (
          <div className="text-[9px] text-neutral-500 text-center py-4">
            {filter ? "No matches" : "Empty directory"}
          </div>
        ) : (
          sortedFiles.map((entry) => {
            const isAudio = !entry.isDirectory && AUDIO_EXTENSIONS.has(entry.format);
            const isPreviewing = preview.path === entry.path && (preview.state === "playing" || preview.state === "loading");

            return (
              <div
                key={entry.path}
                className="flex items-center gap-1 px-1.5 py-0.5 cursor-pointer hover:bg-neutral-800 group"
                onClick={() => handleEntryClick(entry)}
                onDoubleClick={() => handleEntryDoubleClick(entry)}
                draggable={!entry.isDirectory}
                onDragStart={(e) => handleDragStart(entry, e)}
                onDragEnd={() => setDraggedFile(null)}
                title={`${entry.name}${isAudio ? `\n${formatDuration(entry.duration)} | ${entry.sampleRate}Hz | ${entry.numChannels}ch | ${formatSize(entry.size)}` : ""}`}
              >
                {/* Icon */}
                <span className="shrink-0 text-neutral-500">
                  {entry.isDirectory ? (
                    <Folder size={12} className="text-yellow-600" />
                  ) : isAudio ? (
                    <Music size={12} className="text-blue-400" />
                  ) : (
                    <File size={12} />
                  )}
                </span>

                {/* Name */}
                <span className="flex-1 text-[9px] text-neutral-300 truncate">
                  {entry.name}
                </span>

                {/* Preview button for audio files */}
                {isAudio && (
                  <button
                    type="button"
                    className="flex size-8 shrink-0 items-center justify-center rounded hover:bg-neutral-700 focus-visible:outline-2 focus-visible:outline-blue-400"
                    onClick={(e) => handlePreview(entry, e)}
                    onDoubleClick={(e) => e.stopPropagation()}
                    aria-label={`${isPreviewing ? "Stop preview of" : "Preview"} ${entry.name}`}
                    title={isPreviewing ? "Stop preview" : "Preview"}
                  >
                    {isPreviewing ? (
                      <Square size={12} className="text-orange-400" />
                    ) : (
                      <Play size={12} className="text-green-400" />
                    )}
                  </button>
                )}

                {/* Duration for audio files */}
                {isAudio && entry.duration > 0 && (
                  <span className="shrink-0 text-[7px] text-neutral-500 font-mono">
                    {formatDuration(entry.duration)}
                  </span>
                )}
              </div>
            );
          })
        )}
      </div>

      <MediaPreviewControls key={preview.path} preview={preview}
        onPlay={() => { void previewController.current?.start(preview.path); }}
        onStop={() => { void previewController.current?.stop(); }}
        onSeek={(seconds) => { void previewController.current?.seek(seconds); }}
        onVolume={(decibels) => { void previewController.current?.volume(decibels); }} />

      {/* Status bar */}
      <div className="h-4 bg-neutral-800 border-t border-neutral-700 flex items-center px-2 shrink-0">
        <span className="text-[8px] text-neutral-500">
          {sortedFiles.length} items
          {filter && ` (${files.length} total)`}
        </span>
      </div>
    </div>
  );
}
