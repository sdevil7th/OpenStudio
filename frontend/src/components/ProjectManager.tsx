import { useEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { preparePhoneMix } from "../services/phoneExport";
import { getProjectEpoch } from "../utils/projectLifetime";
import {
  projectMediaInventory,
  trackMatchesSearch,
} from "../utils/projectMedia";
import {
  getFXChainSlots,
  subscribeToFXChainChanged,
  type FXChainType,
} from "../utils/fxChain";
import { Modal, Button, Input } from "./ui";
import { FXChainPanel } from "./FXChainPanel";

import {LocalJobInbox} from "./LocalJobInbox";
import {CloudSyncPanel} from "./CloudSyncPanel";
import {supported as cloudSupported} from "../services/desktopCloud";

type Tab = "Tracks" | "Media" | "Groups" | "FX & windows" | "Cloud sync" | "Local jobs";
type Chain = {
  trackId: string;
  trackName: string;
  chainType: FXChainType;
  names: string[];
};
type Editor = Awaited<
  ReturnType<typeof nativeBridge.getProjectPluginWindows>
>[number];
const linkedParameters = ["volume", "pan", "mute", "solo", "armed", "fxBypass"];
const wordsMatch = (text: string, query: string) =>
  query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.toLowerCase().includes(word));
const selectClass =
  "min-h-9 min-w-0 rounded border border-daw-border bg-daw-dark px-2 focus-visible:outline focus-visible:outline-daw-accent";

/** Inventory and navigation only; mutations reuse the store's undoable actions. */
export function ProjectManager({ onClose }: { onClose: () => void }) {
  const s = useDAWStore(
    useShallow((state) => ({
      tracks: state.tracks,
      groups: state.trackGroups,
      launcher: state.clipLauncher,
      click: state.metronomeClickPath,
      accent: state.metronomeAccentPath,
      projectName: state.projectName,
      projectPath: state.projectPath,
      locked: state.globalLocked,
      historyBusy: state.historyBusy,
      loading: state.isProjectLoading,
      playing: state.transport.isPlaying,
      recording: state.transport.isRecording,
      masterFxCount: state.masterFxCount,
    })),
  );
  const tabs:Tab[]=["Tracks","Media","Groups","FX & windows"];
  if(cloudSupported())tabs.push("Cloud sync");
  if(typeof window!=="undefined" && window.__JUCE__?.backend?.desktopInbox)tabs.push("Local jobs");
  const [tab, setTab] = useState<Tab>("Tracks"),
    [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>(() => [
    ...useDAWStore.getState().selectedTrackIds,
  ]);
  const [rename, setRename] = useState("Track"),
    [color, setColor] = useState("#0078d4"),
    [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  const [exists, setExists] = useState<Record<string, boolean>>({}),
    [pending, setPending] = useState<Record<string, string>>({}),
    [candidates, setCandidates] = useState<Record<string, string[]>>({}),
    [missingOnly, setMissingOnly] = useState(false);
  const [groupId, setGroupId] = useState(""),
    [groupName, setGroupName] = useState("Track group"),
    [members, setMembers] = useState<string[]>([]),
    [lead, setLead] = useState(""),
    [params, setParams] = useState<string[]>(["volume", "mute", "solo"]);
  const [chains, setChains] = useState<Chain[]>([]),
    [monitorNames, setMonitorNames] = useState<string[]>([]),
    [windows, setWindows] = useState<Editor[]>([]),
    [fxChain, setFXChain] = useState<Chain | null>(null);
  const [phoneJob, setPhoneJob] = useState<AbortController>();
  useEffect(() => () => phoneJob?.abort(), [phoneJob]);
  const generation = useRef(0),
    fxRequest = useRef(0);
  useEffect(
    () => () => {
      ++generation.current;
      ++fxRequest.current;
    },
    [],
  );
  const media = useMemo(
    () =>
      projectMediaInventory({
        tracks: s.tracks,
        clipLauncher: s.launcher,
        metronomeClickPath: s.click,
        metronomeAccentPath: s.accent,
      }),
    [s.tracks, s.launcher, s.click, s.accent],
  );
  const mediaIdentity = media.map((item) => item.key).join("\n");
  const projectEpoch = getProjectEpoch();
  useEffect(() => {
    ++generation.current;
    setBusy(false);
    setPending({});
    setCandidates({});
    setExists({});
    setGroupId("");
    setMembers([]);
    setFXChain(null);
    setSelected([...useDAWStore.getState().selectedTrackIds]);
  }, [projectEpoch]);
  useEffect(() => {
    if (groupId && !s.groups.some((group) => group.id === groupId))
      setGroupId("");
  }, [s.groups, groupId]);
  useEffect(() => {
    setExists({});
    setCandidates({});
    setPending({});
  }, [mediaIdentity]);
  useEffect(() => {
    setSelected((ids) =>
      ids.filter((id) => s.tracks.some((track) => track.id === id)),
    );
    setConfirmDelete(false);
  }, [s.tracks]);
  const disabled = busy || s.locked || s.historyBusy || s.loading;
  const mediaDisabled = disabled || s.playing || s.recording;
  useEffect(() => setConfirmDelete(false), [selected]);
  const selectedIds = selected.filter((id) =>
    s.tracks.some((track) => track.id === id),
  );
  const run = async (operation: (current: () => boolean) => Promise<void>) => {
    const token = ++generation.current,
      epoch = getProjectEpoch();
    const current = () =>
      token === generation.current && epoch === getProjectEpoch();
    setBusy(true);
    setMessage("");
    try {
      await operation(current);
    } catch (error) {
      if (current()) setMessage(String(error));
    } finally {
      if (current()) setBusy(false);
    }
  };
  const scan = () =>
    run(async (current) => {
      if (!nativeBridge.hasNativeBackend())
        throw new Error("Open the desktop app to check local media files.");
      const found: Record<string, boolean> = {};
      for (let i = 0; i < media.length; i += 16) {
        await Promise.all(
          media.slice(i, i + 16).map(async (item) => {
            found[item.key] = await nativeBridge.fileExists(item.path);
          }),
        );
        if (!current()) return;
      }
      setExists(found);
      setMessage(
        `${media.filter((item) => !found[item.key]).length} missing of ${media.length} referenced files.`,
      );
    });
  const refreshFX = async () => {
    const request = ++fxRequest.current,
      epoch = getProjectEpoch();
    try {
      const result: Chain[] = [];
      for (const track of s.tracks) {
        const stages = await Promise.all(
          (["input", "track"] as const).map(async (chainType) => ({
            trackId: track.id,
            trackName: track.name,
            chainType,
            names: (await getFXChainSlots(track.id, chainType)).map(
              (slot) => `${slot.name}${slot.bypassed ? " (bypassed)" : ""}`,
            ),
          })),
        );
        if (request !== fxRequest.current || epoch !== getProjectEpoch())
          return;
        result.push(...stages);
      }
      const [master, monitor, editors] = await Promise.all([
        nativeBridge.getMasterFX(),
        nativeBridge.getMonitoringFX(),
        nativeBridge.getProjectPluginWindows(),
      ]);
      if (request !== fxRequest.current || epoch !== getProjectEpoch()) return;
      result.push({
        trackId: "master",
        trackName: "Master",
        chainType: "master",
        names: master.map((slot) => slot.name),
      });
      setChains(result);
      setMonitorNames(monitor.map((slot) => slot.name));
      setWindows(editors);
    } catch (error) {
      if (request === fxRequest.current)
        setMessage(`FX inventory unavailable: ${String(error)}`);
    }
  };
  useEffect(() => {
    if (tab !== "FX & windows") return;
    void refreshFX();
    const stop = subscribeToFXChainChanged(() => void refreshFX());
    return () => {
      stop();
      ++fxRequest.current;
    };
  }, [tab, s.tracks, s.masterFxCount]);
  const chooseGroup = (id: string) => {
    const group = s.groups.find((item) => item.id === id);
    setGroupId(id);
    setGroupName(group?.name ?? "Track group");
    setMembers(group ? [...group.memberTrackIds] : selectedIds);
    setLead(group?.leadTrackId ?? selectedIds[0] ?? "");
    setParams(group ? [...group.linkedParams] : ["volume", "mute", "solo"]);
  };
  const reveal = (id: string, clipId?: string) => {
    const store = useDAWStore.getState();
    if (!store.revealProjectTrack(id)) return;
    if (clipId) {
      const clip = store.tracks
        .find((track) => track.id === id)
        ?.clips.find((clip) => clip.id === clipId);
      if (clip) {
        store.selectClip(clipId);
        useDAWStore.setState({
          scrollX: Math.max(0, clip.startTime * store.pixelsPerSecond - 80),
        });
      }
    }
    onClose();
  };
  const visibleTracks = s.tracks.filter((track) =>
    trackMatchesSearch(track, query),
  );
  const visibleMedia = media.filter(
    (item) =>
      (!missingOnly || exists[item.key] === false) &&
      wordsMatch(
        [
          item.name,
          item.path,
          ...item.uses.map(
            (use) =>
              `${use.label} ${s.tracks.find((track) => track.id === use.trackId)?.name ?? ""}`,
          ),
        ].join(" "),
        query,
      ),
  );
  return (
    <>
      <Modal
        isOpen={!fxChain}
        onClose={busy ? () => {} : onClose}
        title="Project Manager / Media Pool"
        size="xl"
        closeOnEscape={!busy}
        closeOnOverlayClick={!busy}
        showCloseButton={!busy}
      >
        <div className="@container flex min-w-0 flex-col gap-3 text-sm text-daw-text">
          <p className="min-w-0 break-all text-xs text-daw-text-muted">
            {s.projectName || "Untitled project"} ·{" "}
            {s.projectPath || "Not saved"}
          </p>
          <div
            role="tablist"
            aria-label="Project inventory"
            className="flex flex-wrap gap-2"
          >
            {tabs.map(
              (name) => (
                <Button
                  key={name}
                  role="tab"
                  id={`project-tab-${name.replace(/\W/g, "")}`}
                  aria-controls="project-inventory-panel"
                  tabIndex={tab === name ? 0 : -1}
                  onKeyDown={(event) => {
                    const delta =
                      event.key === "ArrowRight"
                        ? 1
                        : event.key === "ArrowLeft"
                          ? -1
                          : 0;
                    if (!delta && event.key !== "Home" && event.key !== "End")
                      return;
                    event.preventDefault();
                    const next =
                      event.key === "Home"
                        ? 0
                        : event.key === "End"
                          ? tabs.length - 1
                          : (tabs.indexOf(name) + delta + tabs.length) %
                            tabs.length;
                    setTab(tabs[next]);
                    setQuery("");
                    setMessage("");
                    event.currentTarget.parentElement
                      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                      [next]?.focus();
                  }}
                  aria-selected={tab === name}
                  active={tab === name}
                  onClick={() => {
                    setTab(name);
                    setQuery("");
                    setMessage("");
                  }}
                >
                  {name}
                </Button>
              ),
            )}
          </div>
          {tab!=="Cloud sync" && tab!=="Local jobs" && <Input
            label="Search project"
            aria-label="Search project"
            placeholder="Names, paths, clip names or notes"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            fullWidth
            inputClassName="min-w-0"
          />}
          {s.locked && <p role="status">Project editing is locked.</p>}
          <div
            role="tabpanel"
            id="project-inventory-panel"
            aria-labelledby={`project-tab-${tab.replace(/\W/g, "")}`}
            className="flex max-h-[52dvh] min-h-40 min-w-0 flex-col gap-3 overflow-y-auto"
          >
            {tab==="Local jobs" && <LocalJobInbox key={s.projectPath||"unsaved"} disabled={mediaDisabled}/>}
            {tab==="Cloud sync" && <CloudSyncPanel key={s.projectPath||"unsaved"} close={onClose} disabled={mediaDisabled}/>}
            {tab === "Tracks" && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    disabled={disabled}
                    onClick={() =>
                      setSelected((ids) => [
                        ...new Set([
                          ...ids,
                          ...visibleTracks.map((track) => track.id),
                        ]),
                      ])
                    }
                  >
                    Select search results
                  </Button>
                  <Button onClick={() => setSelected([])}>
                    Clear selection
                  </Button>
                  <span>{selectedIds.length} selected</span>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <Input
                    label="Bulk name prefix"
                    value={rename}
                    maxLength={80}
                    onChange={(event) => setRename(event.target.value)}
                  />
                  <Button
                    disabled={disabled || !selectedIds.length || !rename.trim()}
                    onClick={() =>
                      useDAWStore
                        .getState()
                        .renameTracks(selectedIds, rename.trim())
                    }
                  >
                    Rename selected
                  </Button>
                  <label className="flex flex-col gap-1">
                    Track color
                    <input
                      aria-label="Track color"
                      type="color"
                      value={color}
                      onChange={(event) => setColor(event.target.value)}
                      className="h-9 w-12"
                    />
                  </label>
                  <Button
                    disabled={disabled || !selectedIds.length}
                    onClick={() =>
                      useDAWStore
                        .getState()
                        .setTracksColorWithUndo(selectedIds, color)
                    }
                  >
                    Color selected
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={disabled || selectedIds.length < 2}
                    onClick={() => {
                      setTab("Groups");
                      chooseGroup("");
                    }}
                  >
                    Group selected
                  </Button>
                  <Button
                    variant="danger"
                    disabled={
                      disabled ||
                      s.playing ||
                      s.recording ||
                      !selectedIds.length
                    }
                    onClick={() => {
                      if (!confirmDelete) {
                        setConfirmDelete(true);
                        return;
                      }
                      void run(async () => {
                        await useDAWStore
                          .getState()
                          .deleteSelectedTracks({ trackIds: selectedIds });
                        setConfirmDelete(false);
                      });
                    }}
                  >
                    {confirmDelete
                      ? `Confirm delete ${selectedIds.length} tracks`
                      : "Delete selected"}
                  </Button>
                </div>
                {visibleTracks.map((track) => (
                  <div
                    key={track.id}
                    className="flex min-w-0 flex-wrap items-center gap-2 rounded border border-daw-border p-2"
                  >
                    <label className="flex min-w-0 flex-1 items-center gap-2">
                      <input
                        type="checkbox"
                        aria-label={`Select ${track.name}`}
                        checked={selectedIds.includes(track.id)}
                        onChange={() => {
                          setConfirmDelete(false);
                          setSelected((ids) =>
                            ids.includes(track.id)
                              ? ids.filter((id) => id !== track.id)
                              : [...ids, track.id],
                          );
                        }}
                      />
                      <span className="min-w-0 break-words">
                        {track.name}{" "}
                        <span className="text-xs text-daw-text-muted">
                          {track.type} ·{" "}
                          {track.clips.length + track.midiClips.length} clips
                          {s.groups.some((group) =>
                            group.memberTrackIds.includes(track.id),
                          )
                            ? " · grouped"
                            : ""}
                          {track.frozen ? " · frozen" : ""}
                        </span>
                      </span>
                    </label>
                    <Button
                      disabled={disabled}
                      onClick={() => reveal(track.id)}
                    >
                      Reveal track
                    </Button>
                  </div>
                ))}
                {!visibleTracks.length && <p>No matching tracks.</p>}
              </>
            )}
            {tab === "Media" && (
              <>
                <p className="text-xs text-daw-text-muted">
                  Includes arrangement, retained takes/comps, warp/freeze
                  sources, sampler files, metronome samples and launcher audio.
                  Plugin-owned files are managed by their plugin.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    disabled={busy || s.loading}
                    onClick={() => void scan()}
                  >
                    Check files
                  </Button>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={missingOnly}
                      onChange={(event) => setMissingOnly(event.target.checked)}
                    />
                    Missing only
                  </label>
                  <Button
                    disabled={
                      mediaDisabled ||
                      !media.some((item) => exists[item.key] === false)
                    }
                    onClick={() =>
                      void run(async (current) => {
                        const directory = await nativeBridge.browseForFolder(
                          "Search for missing project media",
                        );
                        if (!directory || !current()) return;
                        const missing = media.filter(
                          (item) => exists[item.key] === false,
                        );
                        const result =
                          await nativeBridge.findProjectMediaCandidates(
                            directory,
                            [...new Set(missing.map((item) => item.name))],
                          );
                        if (!current()) return;
                        if (!result.success) throw new Error(result.error);
                        setCandidates(
                          Object.fromEntries(
                            missing.map((item) => [
                              item.key,
                              result.matches?.[item.name.toLowerCase()] ?? [],
                            ]),
                          ),
                        );
                        setPending({});
                        setMessage(
                          result.truncated
                            ? "Search limit reached. Choose a narrower folder. Review each candidate; duplicate names require a choice."
                            : "Review candidates, then apply relinks. No filename match is applied automatically.",
                        );
                      })
                    }
                  >
                    Search folder…
                  </Button>
                </div>
                {s.playing && <p>Stop playback before relinking.</p>}
                {visibleMedia.map((item) => (
                  <div
                    key={item.key}
                    className="flex min-w-0 flex-col gap-2 rounded border border-daw-border p-2"
                  >
                    <div className="flex min-w-0 flex-wrap items-start gap-2">
                      <div className="min-w-0 basis-full @lg:flex-1 @lg:basis-0">
                        <p className="break-words font-medium">
                          {item.name} ·{" "}
                          {exists[item.key] === undefined
                            ? "Unchecked"
                            : exists[item.key]
                              ? "Available"
                              : "Missing"}
                        </p>
                        <p className="break-all text-xs text-daw-text-muted">
                          {item.path}
                        </p>
                        <p className="break-words text-xs">
                          {item.uses.length} references ·{" "}
                          {[...new Set(item.uses.map((use) => use.label))].join(
                            ", ",
                          )}
                        </p>
                      </div>
                      <Button
                        disabled={mediaDisabled}
                        onClick={() =>
                          void run(async (current) => {
                            const path = await nativeBridge.showOpenDialog(
                              "Choose replacement media",
                              item.uses.some(u=>u.linkedKind==="linked-picture") ? "*.mp4;*.mov;*.m4v;*.mkv;*.avi;*.webm;*.wmv;*.mpeg;*.mpg" : "*.wav;*.aif;*.aiff;*.flac;*.ogg;*.mp3;*.m4a;*.sf2",
                            );
                            if (path && current())
                              setPending((old) => ({
                                ...old,
                                [item.key]: path,
                              }));
                          })
                        }
                      >
                        Locate…
                      </Button>
                      {item.uses.some((use) => use.trackId) && (
                        <Button
                          disabled={disabled}
                          onClick={() => {
                            const use = item.uses.find((use) => use.trackId)!;
                            reveal(use.trackId!, use.clipId);
                          }}
                        >
                          Reveal use
                        </Button>
                      )}
                    </div>
                    {!!candidates[item.key]?.length && (
                      <label className="flex min-w-0 flex-col gap-1">
                        Replacement for {item.name}
                        <select
                          className={selectClass}
                          value={pending[item.key] ?? ""}
                          onChange={(event) =>
                            setPending((old) => ({
                              ...old,
                              [item.key]: event.target.value,
                            }))
                          }
                        >
                          <option value="">
                            Choose a candidate ({candidates[item.key].length})
                          </option>
                          {candidates[item.key].map((path) => (
                            <option key={path} value={path}>
                              {path}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {candidates[item.key]?.length === 0 && (
                      <p className="text-xs">No matching filename found.</p>
                    )}
                    {pending[item.key] && (
                      <p className="break-all text-xs text-amber-300">
                        Replace with: {pending[item.key]}
                      </p>
                    )}
                  </div>
                ))}
                {!visibleMedia.length && (
                  <p>
                    No matching media. Use Check files before filtering missing
                    files.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    disabled={
                      mediaDisabled || !Object.values(pending).some(Boolean)
                    }
                    onClick={() =>
                      void run(async (current) => {
                        const mappings = media
                          .filter((item) => pending[item.key])
                          .map((item) => ({
                            originalPath: item.path,
                            newPath: pending[item.key],
                          }));
                        const ok = await useDAWStore
                          .getState()
                          .relinkProjectMedia(mappings);
                        if (current()) {
                          if (!ok)
                            throw new Error(
                              "Relink failed. Check the project status; no successful relink was recorded.",
                            );
                          setPending({});
                          setCandidates({});
                          setExists({});
                          setMessage(
                            `Relinked ${mappings.length} files with one Undo.`,
                          );
                        }
                      })
                    }
                  >
                    Apply relinks (
                    {Object.values(pending).filter(Boolean).length})
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setPending({});
                      setCandidates({});
                    }}
                  >
                    Clear replacements
                  </Button>
                </div>
              </>
            )}
            {tab === "Groups" && (
              <>
                <p className="text-xs">
                  A track belongs to one linked group. Moving members here
                  updates both groups with one Undo. Removing a group keeps its
                  tracks.
                </p>
                <label className="flex flex-col gap-1">
                  Track group
                  <select
                    aria-label="Track group"
                    className={selectClass}
                    value={
                      s.groups.some((group) => group.id === groupId)
                        ? groupId
                        : ""
                    }
                    onChange={(event) => chooseGroup(event.target.value)}
                  >
                    <option value="">New group</option>
                    {s.groups
                      .filter(
                        (group) =>
                          group.id === groupId ||
                          wordsMatch(
                            [
                              group.name,
                              ...group.memberTrackIds.map(
                                (id) =>
                                  s.tracks.find((track) => track.id === id)
                                    ?.name ?? "",
                              ),
                            ].join(" "),
                            query,
                          ),
                      )
                      .map((group) => (
                        <option key={group.id} value={group.id}>
                          {group.name} ({group.memberTrackIds.length})
                        </option>
                      ))}
                  </select>
                </label>
                <Input
                  label="Group name"
                  value={groupName}
                  maxLength={80}
                  onChange={(event) => setGroupName(event.target.value)}
                />
                <div className="flex flex-wrap gap-3">
                  {linkedParameters.map((param) => (
                    <label key={param} className="flex items-center gap-1">
                      <input
                        type="checkbox"
                        checked={params.includes(param)}
                        onChange={() =>
                          setParams((old) =>
                            old.includes(param)
                              ? old.filter((item) => item !== param)
                              : [...old, param],
                          )
                        }
                      />
                      {param === "armed"
                        ? "Record arm"
                        : param === "fxBypass"
                          ? "FX bypass"
                          : param}
                    </label>
                  ))}
                </div>
                <div className="flex max-h-40 flex-col overflow-y-auto rounded border border-daw-border p-2">
                  {s.tracks
                    .filter((track) => trackMatchesSearch(track, query))
                    .map((track) => (
                      <label
                        key={track.id}
                        className="flex min-w-0 items-center gap-2 py-1"
                      >
                        <input
                          type="checkbox"
                          checked={members.includes(track.id)}
                          onChange={() =>
                            setMembers((old) =>
                              old.includes(track.id)
                                ? old.filter((id) => id !== track.id)
                                : [...old, track.id],
                            )
                          }
                        />
                        <span className="break-words">{track.name}</span>
                      </label>
                    ))}
                </div>
                <label className="flex flex-col gap-1">
                  Group leader
                  <select
                    aria-label="Group leader"
                    className={selectClass}
                    value={members.includes(lead) ? lead : (members[0] ?? "")}
                    onChange={(event) => setLead(event.target.value)}
                  >
                    {members
                      .filter((id) => s.tracks.some((track) => track.id === id))
                      .map((id) => (
                        <option key={id} value={id}>
                          {s.tracks.find((track) => track.id === id)?.name}
                        </option>
                      ))}
                  </select>
                </label>
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={
                      disabled ||
                      members.filter((id) =>
                        s.tracks.some((track) => track.id === id),
                      ).length < 2 ||
                      !groupName.trim()
                    }
                    onClick={() => {
                      const store = useDAWStore.getState(),
                        leader = members.includes(lead) ? lead : members[0];
                      if (groupId)
                        store.updateTrackGroup(groupId, {
                          name: groupName,
                          leadTrackId: leader,
                          memberTrackIds: members,
                          linkedParams: params,
                        });
                      else {
                        store.addTrackGroup(groupName, leader, members, params);
                        setGroupId(
                          useDAWStore.getState().trackGroups.slice(-1)[0]?.id ??
                            "",
                        );
                      }
                      setMessage(
                        "Track group saved. Use Undo to restore its previous membership.",
                      );
                    }}
                  >
                    Save group
                  </Button>
                  <Button
                    disabled={
                      disabled ||
                      !groupId ||
                      !s.groups.some((group) => group.id === groupId)
                    }
                    onClick={() => {
                      useDAWStore.getState().removeTrackGroup(groupId);
                      chooseGroup("");
                    }}
                  >
                    Remove group
                  </Button>
                  <Button
                    disabled={disabled || !members.length}
                    onClick={() => {
                      useDAWStore.setState({
                        selectedTrackIds: members,
                        selectedTrackId: members[0],
                      });
                      reveal(members[0]);
                      useDAWStore.setState({
                        selectedTrackIds: members,
                        selectedTrackId: members[0],
                      });
                    }}
                  >
                    Select group tracks
                  </Button>
                </div>
              </>
            )}
            {tab === "FX & windows" && (
              <>
                <Button
                  disabled={busy || s.loading}
                  onClick={() => void refreshFX()}
                >
                  Refresh FX and windows
                </Button>
                {chains
                  .filter((chain) =>
                    wordsMatch(
                      `${chain.trackName} ${chain.chainType} ${chain.names.join(" ")}`,
                      query,
                    ),
                  )
                  .map((chain) => (
                    <div
                      key={`${chain.trackId}:${chain.chainType}`}
                      className="flex min-w-0 flex-wrap items-center gap-2 rounded border border-daw-border p-2"
                    >
                      <div className="min-w-0 flex-1 break-words">
                        {chain.trackName} · {chain.chainType} FX
                        <p className="text-xs text-daw-text-muted">
                          {chain.names.join(", ") || "Empty chain"}
                        </p>
                      </div>
                      <Button
                        disabled={disabled}
                        onClick={() => setFXChain(chain)}
                      >
                        Manage chain
                      </Button>
                    </div>
                  ))}
                {s.tracks
                  .filter(
                    (track) =>
                      track.instrumentPlugin &&
                      wordsMatch(
                        `${track.name} ${track.instrumentPlugin}`,
                        query,
                      ),
                  )
                  .map((track) => (
                    <div
                      key={track.id}
                      className="flex min-w-0 flex-wrap items-center gap-2 rounded border border-daw-border p-2"
                    >
                      <span className="min-w-0 flex-1 break-words">
                        {track.name} · instrument: {track.instrumentPlugin}
                      </span>
                      <Button
                        disabled={disabled}
                        onClick={() => reveal(track.id)}
                      >
                        Reveal instrument track
                      </Button>
                    </div>
                  ))}
                {wordsMatch(`Monitoring ${monitorNames.join(" ")}`, query) && (
                  <div className="flex min-w-0 flex-wrap items-center gap-2 rounded border border-daw-border p-2">
                    <span className="min-w-0 flex-1 break-words">
                      Monitoring FX: {monitorNames.join(", ") || "Empty chain"}
                    </span>
                    <Button
                      onClick={() => {
                        useDAWStore.setState({ showMixer: true });
                        onClose();
                      }}
                    >
                      Open mixer
                    </Button>
                  </div>
                )}
                <h3 className="font-medium">Open plugin windows</h3>
                {windows
                  .filter((editor) =>
                    wordsMatch(`${editor.name} ${editor.kind}`, query),
                  )
                  .map((editor) => (
                    <div
                      key={editor.id}
                      className="flex min-w-0 flex-wrap items-center gap-2 rounded border border-daw-border p-2"
                    >
                      <span className="min-w-0 flex-1 break-words">
                        {editor.name} ·{" "}
                        {editor.kind === "builtin"
                          ? "Built-in editor"
                          : "Native editor"}
                      </span>
                      {(["focus", "close"] as const).map((action) => (
                        <Button
                          key={action}
                          disabled={busy}
                          onClick={() =>
                            void run(async (current) => {
                              const ok =
                                await nativeBridge.manageProjectPluginWindow(
                                  editor.id,
                                  action,
                                );
                              if (current()) {
                                if (!ok)
                                  setMessage(
                                    "This editor has already closed or changed. Refresh the window list.",
                                  );
                                await refreshFX();
                              }
                            })
                          }
                        >
                          {action === "focus" ? "Focus window" : "Close window"}
                        </Button>
                      ))}
                    </div>
                  ))}
                {!windows.length && (
                  <p className="text-xs">
                    No floating plugin windows are open.
                  </p>
                )}
              </>
            )}
          </div>
          <p role="status" className="min-h-5 break-all text-xs text-amber-300">
            {phoneJob ? "Preparing a local copy and stereo mix…" : busy ? "Working…" : message}
          </p>
          <div className="flex flex-wrap gap-2 border-t border-daw-border pt-3">
            <Button
              disabled={mediaDisabled}
              onClick={() =>
                void run(async (current) => {
                  const directory = await nativeBridge.browseForFolder(
                    "Collect project into a new folder",
                  );
                  if (!directory || !current()) return;
                  const result = await useDAWStore
                    .getState()
                    .collectProjectMedia(directory);
                  if (!current()) return;
                  if (!result.success)
                    throw new Error(result.error || "Collection failed.");
                  setMessage(
                    `Collected ${result.copied} files: ${result.projectPath}. ${result.limitations || ""}`,
                  );
                })
              }
            >
              Collect audio copy…
            </Button>
            {phoneJob ? (
              <Button onClick={() => phoneJob.abort()}>Cancel phone mix</Button>
            ) : (
              <Button
                disabled={mediaDisabled}
                title="Collect this project and render the master from zero at 48 kHz with up to three seconds of tail"
                onClick={() =>
                  void run(async (current) => {
                    const parent = await nativeBridge.browseForFolder("Prepare a local copy for phone and web");
                    if (!parent || !current()) return;
                    const job = new AbortController();
                    setPhoneJob(job);
                    try {
                      const path = await preparePhoneMix(parent, current, job.signal);
                      if (current()) setMessage(
                        `Ready beside ${path}. In the linked Studio web project, choose Export → Bring back desktop mix. Choose session.osproj and StudioMix WAV together. Keep the desktop folder.`,
                      );
                    } catch (error) {
                      if (!job.signal.aborted) throw error;
                      if (current()) setMessage("Cancelled. Ignore any unfinished copy in the chosen folder.");
                    } finally {
                      setPhoneJob(undefined);
                    }
                  })
                }
              >
                Prepare for phone…
              </Button>
            )}
            <Button
              disabled={mediaDisabled}
              onClick={() => {
                useDAWStore.getState().toggleCleanProject();
                onClose();
              }}
            >
              Clean directory…
            </Button>
            <Button disabled={busy} onClick={onClose}>
              Close
            </Button>
          </div>
          <p className="text-xs text-daw-text-muted">
            Collection writes a new portable audio folder without changing this
            project. Plugin binaries and opaque plugin-owned resources,
            including NAM/IR assets, need separate transfer; see
            collection-report.json.
          </p>
        </div>
      </Modal>
      {fxChain && (
        <FXChainPanel
          trackId={fxChain.trackId}
          trackName={fxChain.trackName}
          chainType={fxChain.chainType}
          onClose={() => {
            setFXChain(null);
            void refreshFX();
          }}
        />
      )}
    </>
  );
}
