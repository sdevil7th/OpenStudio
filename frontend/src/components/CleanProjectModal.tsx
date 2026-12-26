import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { nativeBridge } from "../services/NativeBridge";
import { useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import {
  getProjectEpoch,
  getProjectEditRevision,
} from "../utils/projectLifetime";
import { Modal, Button } from "./ui";

type FileRow = { path: string; size: number; selected: boolean };
const identity = () =>
  `${getProjectEpoch()}:${getProjectEditRevision()}:${commandManager.getRevision()}:${useDAWStore.getState().projectPath}`;
const blocked = () => {
  const s = useDAWStore.getState();
  return (
    !s.projectPath ||
    s.isModified ||
    s.isProjectLoading ||
    s.transport.isPlaying ||
    s.transport.isRecording ||
    commandManager.isBusy() ||
    commandManager.canUndo() ||
    commandManager.canRedo()
  );
};
export function CleanProjectModal({
  isOpen,
  onClose,
}: {
  isOpen: boolean;
  onClose: () => void;
}) {
  const state = useDAWStore(
    useShallow((s) => ({
      projectPath: s.projectPath,
      isModified: s.isModified,
      canUndo: s.canUndo,
      canRedo: s.canRedo,
      busy: s.historyBusy,
      loading: s.isProjectLoading,
      playing: s.transport.isPlaying,
      recording: s.transport.isRecording,
    })),
  );
  const [files, setFiles] = useState<FileRow[]>([]),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [confirm, setConfirm] = useState(false);
  const scanIdentity = useRef("");
  const request = useRef(0);
  const unavailable =
    !state.projectPath ||
    state.isModified ||
    state.canUndo ||
    state.canRedo ||
    state.busy ||
    state.loading ||
    state.playing ||
    state.recording;
  useEffect(
    () => () => {
      ++request.current;
    },
    [],
  );
  const scan = async () => {
    if (blocked()) return;
    const token = ++request.current,
      current = identity();
    setBusy(true);
    setConfirm(false);
    setMessage("");
    setFiles([]);
    try {
      const s = useDAWStore.getState(),
        references = await s.getProjectMediaReferences();
      if (current !== identity() || blocked())
        throw new Error(
          "Project changed. Scan again after saving and reopening.",
        );
      const result = await nativeBridge.cleanProjectDirectory(
        s.projectPath!.replace(/[/\\][^/\\]*$/, ""),
        references,
      );
      if (token !== request.current) return;
      if (current !== identity() || blocked())
        throw new Error("Project changed. Scan again.");
      scanIdentity.current = current;
      setFiles(
        result.orphanedFiles.map((file) => ({ ...file, selected: false })),
      );
      setMessage(
        result.orphanedFiles.length
          ? "Review each file before selecting it."
          : "No unreferenced audio or peak-cache files were found.",
      );
    } catch (error) {
      if (token === request.current) setMessage(String(error));
    } finally {
      if (token === request.current) setBusy(false);
    }
  };
  const selected = files.filter((file) => file.selected);
  const remove = async () => {
    if (blocked() || scanIdentity.current !== identity()) {
      setMessage("The project changed. Scan again.");
      setConfirm(false);
      return;
    }
    if (!confirm) {
      setConfirm(true);
      return;
    }
    setBusy(true);
    try {
      const s = useDAWStore.getState(),
        references = await s.getProjectMediaReferences();
      const fresh = await nativeBridge.cleanProjectDirectory(
        s.projectPath!.replace(/[/\\][^/\\]*$/, ""),
        references,
      );
      if (
        blocked() ||
        scanIdentity.current !== identity() ||
        selected.some(
          (file) =>
            !fresh.orphanedFiles.some(
              (candidate) =>
                candidate.path === file.path && candidate.size === file.size,
            ),
        )
      )
        throw new Error(
          "The project or files changed. Scan again before deleting.",
        );
      const result = await nativeBridge.deleteFiles(
        selected.map((file) => file.path),
      );
      setFiles([]);
      setMessage(
        `Deleted ${result.deleted} files.${result.errors.length ? ` ${result.errors.length} errors: ${result.errors.join("; ")}` : ""}`,
      );
    } catch (error) {
      setMessage(String(error));
    } finally {
      setConfirm(false);
      setBusy(false);
    }
  };
  return (
    <Modal
      isOpen={isOpen}
      onClose={busy ? () => {} : onClose}
      title="Clean Project Directory"
      size="lg"
      closeOnEscape={!busy}
      closeOnOverlayClick={!busy}
      showCloseButton={!busy}
    >
      <div className="flex min-w-0 flex-col gap-3 text-sm text-daw-text">
        <p>
          Find audio and peak-cache files outside this project's known media
          references. Retained takes, comps, frozen sources, sampler files and
          known NAM/IR assets are protected.
        </p>
        <p className="text-amber-300">
          Deletion is permanent. Other projects, backups and opaque third-party
          plugin state may still use these files. Review every selected path.
        </p>
        {unavailable && (
          <p role="status">
            Save and reopen the project to retire live Undo/Redo history, then
            stop playback before cleanup.
          </p>
        )}
        <Button disabled={busy || unavailable} onClick={() => void scan()}>
          {busy ? "Working…" : "Scan directory"}
        </Button>
        <div className="flex max-h-[40dvh] min-h-12 flex-col overflow-y-auto rounded border border-daw-border">
          {files.map((file) => (
            <label
              key={file.path}
              className="flex min-w-0 items-center gap-2 p-2 hover:bg-daw-dark"
            >
              <input
                type="checkbox"
                checked={file.selected}
                disabled={busy || unavailable}
                onChange={() => {
                  setConfirm(false);
                  setFiles((old) =>
                    old.map((item) =>
                      item.path === file.path
                        ? { ...item, selected: !item.selected }
                        : item,
                    ),
                  );
                }}
              />
              <span className="min-w-0 flex-1 break-all">{file.path}</span>
              <span className="shrink-0 text-xs">
                {(file.size / 1048576).toFixed(2)} MB
              </span>
            </label>
          ))}
        </div>
        <p role="status" className="break-words">
          {message}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={busy} onClick={onClose}>
            Close
          </Button>
          <Button
            variant="danger"
            disabled={busy || unavailable || !selected.length}
            onClick={() => void remove()}
          >
            {confirm
              ? `Permanently delete ${selected.length} files`
              : `Delete selected (${selected.length})`}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
