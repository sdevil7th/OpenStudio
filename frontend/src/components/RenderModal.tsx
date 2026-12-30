import { activeDitherType, ditherOptions } from "../utils/renderDither";
import { RenderPresetControls } from "./RenderPresetControls";
import { appDialogs } from "../services/appDialogs";
import { useState, useEffect, useRef } from "react";
import {
  useDAWStore,
  type RenderDialogOptions,
  type RenderSource,
  type RenderBounds,
  type AudioFormat,
  type SampleRate,
  type BitDepth,
} from "../store/useDAWStore";
import { useShallow } from "zustand/shallow";
import { nativeBridge } from "../services/NativeBridge";
import { prepareForManualRender } from "../utils/renderPreparation";
import { beginRenderBatch } from "../utils/renderBatch";
import { joinNativePath } from "../utils/nativePath";
import {
  countRenderOutputs,
  reserveUniqueRenderPath,
  resolveRenderWildcards,
} from "../utils/renderJobPlanning";
import {
  Button,
  Input,
  Select,
  Checkbox,
  Modal,
  ModalContent,
  ModalFooter,
} from "./ui";

import { RenderMetadataControls } from "./RenderMetadataControls";
import { renderMetadataForFormat } from "../utils/renderMetadata";

interface RenderModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const isLossyFormat = (format: AudioFormat) => format === "mp3" || format === "ogg";

/**
 * Render/Export Modal Component
 * Allows users to export their project to various audio formats
 * Based on Reaper's render dialog design
 */
export function RenderModal({ isOpen, onClose }: RenderModalProps) {
  const {
    tracks, timeSelection, projectRange, projectPath, syncClipsWithBackend,
    selectedTrackIds, regions, selectedRegionIds, selectedClipIds, razorEdits,
    projectName, secondaryOutputEnabled, secondaryOutputFormat,
    secondaryOutputBitDepth, addToProjectAfterRender,
    loopEnabled, loopStart, loopEnd,
    renderDialogOptions, setRenderDialogOptions, lastRenderDirectory, setLastRenderDirectory,
    showToast, ditherType, setDitherType, renderMetadata,
  } = useDAWStore(useShallow((s) => ({
    tracks: s.tracks,
    timeSelection: s.timeSelection,
    projectRange: s.projectRange,
    projectPath: s.projectPath,
    syncClipsWithBackend: s.syncClipsWithBackend,
    selectedTrackIds: s.selectedTrackIds,
    regions: s.regions,
    selectedRegionIds: s.selectedRegionIds,
    selectedClipIds: s.selectedClipIds,
    razorEdits: s.razorEdits,
    projectName: s.projectName,
    loopEnabled: s.transport.loopEnabled,
    loopStart: s.transport.loopStart,
    loopEnd: s.transport.loopEnd,
    renderDialogOptions: s.renderDialogOptions,
    setRenderDialogOptions: s.setRenderDialogOptions,
    lastRenderDirectory: s.lastRenderDirectory,
    setLastRenderDirectory: s.setLastRenderDirectory,
    secondaryOutputEnabled: s.secondaryOutputEnabled,
    secondaryOutputFormat: s.secondaryOutputFormat,
    secondaryOutputBitDepth: s.secondaryOutputBitDepth,
    addToProjectAfterRender: s.addToProjectAfterRender,
    showToast: s.showToast,
    ditherType: s.ditherType,
    setDitherType: s.setDitherType,
    renderMetadata: s.renderMetadata,
  })));
  const [renderPhase, setRenderPhase] = useState<"idle" | "rendering" | "cancelling" | "finishing">("idle");
  const isRendering = renderPhase !== "idle";
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderStatus, setRenderStatus] = useState("");
  const activeRender = useRef<AbortController | null>(null);
  useEffect(() => () => activeRender.current?.abort(), []);
  const options = renderDialogOptions;
  const setOptions = (
    next:
      | RenderDialogOptions
      | ((prev: RenderDialogOptions) => RenderDialogOptions)
  ) => {
    const resolved = typeof next === "function" ? next(renderDialogOptions) : next;
    setRenderDialogOptions(resolved);
  };

  const getActiveTimeSelection = () => {
    const liveState = useDAWStore.getState();
    const liveTimeSelection = liveState.timeSelection;
    if (liveTimeSelection && liveTimeSelection.end > liveTimeSelection.start) {
      return liveTimeSelection;
    }
    if (liveState.projectRange.end > liveState.projectRange.start) {
      return {
        start: liveState.projectRange.start,
        end: liveState.projectRange.end,
      };
    }
    if (liveState.transport.loopEnabled && liveState.transport.loopEnd > liveState.transport.loopStart) {
      return {
        start: liveState.transport.loopStart,
        end: liveState.transport.loopEnd,
      };
    }
    return null;
  };

  // Compute project extent from clips: start=0, end=last clip end
  const getProjectExtent = () => {
    let maxEnd = 0;
    for (const track of tracks) {
      for (const clip of track.clips) {
        maxEnd = Math.max(maxEnd, clip.startTime + clip.duration);
      }
    }
    return { start: 0, end: maxEnd };
  };

  const resolveBoundsRange = (bounds: RenderBounds, fallbackStart: number, fallbackEnd: number) => {
    if (bounds === "entire") {
      const extent = getProjectExtent();
      return { startTime: extent.start, endTime: extent.end };
    }
    if (bounds === "time_selection") {
      const selection = getActiveTimeSelection();
      if (selection) {
        return { startTime: selection.start, endTime: selection.end };
      }
      return { startTime: fallbackStart, endTime: fallbackEnd };
    }
    if (bounds === "project_regions") {
      if (regions.length > 0) {
        return {
          startTime: Math.min(...regions.map((region) => region.startTime)),
          endTime: Math.max(...regions.map((region) => region.endTime)),
        };
      }
      return { startTime: fallbackStart, endTime: fallbackEnd };
    }
    if (bounds === "selected_regions") {
      const selectedRegions = regions.filter((region) => selectedRegionIds.includes(region.id));
      if (selectedRegions.length > 0) {
        return {
          startTime: Math.min(...selectedRegions.map((region) => region.startTime)),
          endTime: Math.max(...selectedRegions.map((region) => region.endTime)),
        };
      }
    }
    return { startTime: fallbackStart, endTime: fallbackEnd };
  };

  useEffect(() => {
    if (options.bounds === "custom") return;
    setOptions((prev) => {
      const resolved = resolveBoundsRange(prev.bounds, prev.startTime, prev.endTime);
      if (resolved.startTime === prev.startTime && resolved.endTime === prev.endTime) {
        return prev;
      }
      return { ...prev, ...resolved };
    });
  }, [options.bounds, tracks, timeSelection, projectRange, loopEnabled, loopStart, loopEnd, regions, selectedRegionIds]);

  // On open: always refresh time bounds from current state, handle missing time selection,
  // and set default directory.
  useEffect(() => {
    if (!isOpen) return;
    const activeSelection = getActiveTimeSelection();
    const effectiveBounds =
      renderDialogOptions.bounds === "time_selection" && !activeSelection
        ? ("entire" as const)
        : renderDialogOptions.bounds;
    let next: RenderDialogOptions = { ...renderDialogOptions, bounds: effectiveBounds };
    if (effectiveBounds !== "custom") {
      const resolved = resolveBoundsRange(
        effectiveBounds,
        renderDialogOptions.startTime,
        renderDialogOptions.endTime
      );
      next = { ...next, startTime: resolved.startTime, endTime: resolved.endTime };
    }
    if (!renderDialogOptions.directory) {
      const dir =
        lastRenderDirectory ||
        (projectPath
          ? projectPath.substring(0, Math.max(projectPath.lastIndexOf("\\"), projectPath.lastIndexOf("/")))
          : "");
      if (dir) {
        next = { ...next, directory: dir };
      }
    }
    setOptions(next);
  }, [isOpen]);

  const handleBrowseDirectory = async () => {
    try {
      const ext = options.format;
      const initialDir = options.directory ||
        lastRenderDirectory ||
        (projectPath ? projectPath.substring(0, Math.max(projectPath.lastIndexOf("\\"), projectPath.lastIndexOf("/"))) : "");
      const path = await nativeBridge.showRenderSaveDialog(
        resolveRenderWildcards(options.fileName, { projectName }) || "untitled",
        ext,
        initialDir
      );
      if (path) {
        const lastSlash = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
        const dir = lastSlash >= 0 ? path.substring(0, lastSlash) : "";
        let name = lastSlash >= 0 ? path.substring(lastSlash + 1) : path;
        // Strip extension from filename if present
        const dotIdx = name.lastIndexOf(".");
        if (dotIdx > 0) name = name.substring(0, dotIdx);
        if (dir) setLastRenderDirectory(dir);
        setOptions((prev) => ({ ...prev, directory: dir, fileName: name }));
      }
    } catch (error) {
      console.error("Failed to select directory:", error);
    }
  };

  const calculateLength = () => {
    const length = options.endTime - options.startTime;
    return length > 0 ? length.toFixed(3) : "0.000";
  };

  const getResolvedFileName = (trackName?: string, index?: number, regionName?: string) => {
    return resolveRenderWildcards(options.fileName, { projectName, trackName, index, regionName });
  };

  const getRenderPath = (trackName?: string, index?: number) => {
    const ext = options.format;
    const name = getResolvedFileName(trackName, index);
    return joinNativePath(options.directory, `${name}.${ext}`);
  };

  const selectedAudioClipIds = selectedClipIds.filter((clipId) =>
    tracks.some((track) => track.clips.some((clip) => clip.id === clipId)),
  );

  /** Calculate number of files that will be rendered */
  const getFileCount = () => {
    const rangeCount = options.bounds === "project_regions"
      ? Math.max(1, regions.length)
      : options.bounds === "selected_regions"
        ? Math.max(1, regions.filter((r) => selectedRegionIds.includes(r.id)).length)
        : 1;
    const primaryCount = countRenderOutputs({
      source: options.source,
      trackCount: tracks.length,
      selectedTrackCount: selectedTrackIds.length,
      razorEditCount: razorEdits.length,
      rangeCount,
    });
    return primaryCount * (secondaryOutputEnabled ? 2 : 1);
  };

  /** Build common render params for a single render call */
  const buildRenderParams = (overrides: { source?: string; startTime?: number; endTime?: number; filePath: string }) => {
    const resolvedSource = overrides.source ?? options.source;
    const bitDepthOrQuality = isLossyFormat(options.format)
      ? options.format === "mp3" ? options.mp3Bitrate : options.oggQuality
      : options.bitDepth;
    return {
      source: resolvedSource,
      startTime: overrides.startTime ?? options.startTime,
      endTime: overrides.endTime ?? options.endTime,
      filePath: overrides.filePath,
      format: options.format,
      sampleRate: options.sampleRate,
      bitDepth: bitDepthOrQuality,
      channels: options.channels === "stereo" ? 2 : 1,
      normalize: options.normalize,
      addTail: options.addTail,
      tailLength: options.tailLength,
      includeMetronome: false,
      includedClipIds: resolvedSource === "selected_items" || resolvedSource === "selected_items_master"
        ? selectedAudioClipIds
        : [],
      metadata: renderMetadataForFormat(renderMetadata, options.format),
    };
  };

  /** Render with dither support — delegates to the appropriate bridge method */
  const doRender = async (overrides: { source?: string; startTime?: number; endTime?: number; filePath: string }, signal: AbortSignal) => {
    const params = { ...buildRenderParams(overrides), signal };
    let success: boolean;
    const shouldDither = options.dither
      && !isLossyFormat(options.format)
      && options.bitDepth !== 32;
    if (shouldDither) {
      const ditherType = activeDitherType(useDAWStore.getState().ditherType);
      success = await nativeBridge.renderProjectWithDither({ ...params, ditherType });
    } else {
      success = await nativeBridge.renderProject(params);
    }
    if (!success) {
      signal.throwIfAborted();
      throw new Error(`Audio engine rejected the ${params.source} render for "${params.filePath}".`);
    }
  };

  /** Run a secondary render (convert to secondary format) after primary render */
  type CompletedRender = {
    filePath: string;
    source: string;
    startTime: number;
    endTime: number;
  };

  const renderSecondary = async (primary: CompletedRender, signal: AbortSignal) => {
    if (!secondaryOutputEnabled) return null;
    const ext = secondaryOutputFormat;
    const secPath = primary.filePath.replace(/\.[^.]+$/, `.${ext}`);
    const secondaryParams = {
      ...buildRenderParams({
        source: primary.source,
        startTime: primary.startTime,
        endTime: primary.endTime,
        filePath: secPath,
      }),
      format: secondaryOutputFormat,
      signal,
      metadata: renderMetadataForFormat(renderMetadata, secondaryOutputFormat),
      bitDepth: isLossyFormat(secondaryOutputFormat as AudioFormat)
        ? secondaryOutputFormat === "mp3"
          ? options.mp3Bitrate
          : options.oggQuality
        : secondaryOutputBitDepth,
    };
    let success: boolean;
    if (options.dither
        && !isLossyFormat(secondaryOutputFormat as AudioFormat)
        && secondaryOutputBitDepth !== 32) {
      const ditherType = activeDitherType(useDAWStore.getState().ditherType);
      success = await nativeBridge.renderProjectWithDither({ ...secondaryParams, ditherType });
    } else {
      success = await nativeBridge.renderProject(secondaryParams);
    }
    if (!success) {
      signal.throwIfAborted();
      throw new Error(
        `Primary render completed, but the secondary ${secondaryOutputFormat.toUpperCase()} output failed for "${secPath}".`,
      );
    }
    return secPath;
  };

  /** Add rendered file(s) to project after render */
  const addRenderedToProject = async (filePaths: string[], assertCurrent: () => void) => {
    if (!addToProjectAfterRender) return;
    const store = useDAWStore.getState();
    for (const fp of filePaths) {
      assertCurrent();
      const info = await nativeBridge.importMediaFile(fp);
      assertCurrent();
      if (info) {
        const trackId = crypto.randomUUID();
        const fileName = fp.split(/[/\\]/).pop() || "Rendered";
        const trackName = fileName.replace(/\.[^.]+$/, "");
        store.addTrack({ id: trackId, name: trackName, type: "audio" });
        store.addClip(trackId, {
          id: crypto.randomUUID(),
          filePath: info.filePath,
          name: fileName,
          startTime: 0,
          duration: info.duration,
          offset: 0,
          color: "#4361ee",
          volumeDB: 0,
          fadeIn: 0,
          fadeOut: 0,
          sampleRate: info.sampleRate,
        });
      } else throw new Error(`Could not import the completed output "${fp}".`);
    }
  };

  /** Collect time ranges to render based on bounds setting */
  const getRenderRanges = (): Array<{ start: number; end: number; name?: string }> => {
    if (options.bounds === "project_regions") {
      if (regions.length === 0) return [{ start: options.startTime, end: options.endTime }];
      return regions.map((r) => ({ start: r.startTime, end: r.endTime, name: r.name }));
    }
    if (options.bounds === "selected_regions") {
      const selRegions = regions.filter((r) => selectedRegionIds.includes(r.id));
      if (selRegions.length === 0) return [{ start: options.startTime, end: options.endTime }];
      return selRegions.map((r) => ({ start: r.startTime, end: r.endTime, name: r.name }));
    }
    return [{ start: options.startTime, end: options.endTime }];
  };

  const handleRender = async () => {
    try {
      renderMetadataForFormat(renderMetadata, options.format);
      if (secondaryOutputEnabled) renderMetadataForFormat(renderMetadata, secondaryOutputFormat);
    } catch (failure) {
      void appDialogs.alert(failure instanceof Error ? failure.message : String(failure));
      return;
    }
    if (options.endTime <= options.startTime && options.bounds !== "project_regions" && options.bounds !== "selected_regions") {
      void appDialogs.alert("Invalid render range: end time must be greater than start time.");
      return;
    }
    if (secondaryOutputEnabled && secondaryOutputFormat === options.format) {
      void appDialogs.alert("Secondary output must use a different format from the primary output.");
      return;
    }

    let batch: ReturnType<typeof beginRenderBatch>;
    try { batch = beginRenderBatch(useDAWStore.getState); }
    catch (error) { void appDialogs.alert(String(error)); return; }
    const controller = new AbortController();
    const { signal } = controller;
    activeRender.current = controller;
    const assertCurrent = () => {
      signal.throwIfAborted();
      batch.assertCurrent();
    };
    const renderCurrent = async (params: CompletedRender) => {
      assertCurrent();
      await doRender(params, signal);
      recordCompletedRender(params.filePath, params.source, params.startTime, params.endTime);
      assertCurrent();
    };
    setRenderPhase("rendering");
    setRenderProgress(0);
    setRenderStatus("Checking pitch renders...");
    const renderedFiles: string[] = [];
    const completedRenders: CompletedRender[] = [];
    const reservedPaths = new Set<string>();
    const reservePath = (desiredPath: string, suffix: string) =>
      reserveUniqueRenderPath(desiredPath, suffix, reservedPaths);
    const recordCompletedRender = (filePath: string, source: string, startTime: number, endTime: number) => {
      renderedFiles.push(filePath);
      completedRenders.push({ filePath, source, startTime, endTime });
    };

    try {
      setRenderStatus("Syncing clips...");
      await prepareForManualRender(syncClipsWithBackend, "render-modal", assertCurrent);
      assertCurrent();
      const ranges = getRenderRanges();
      const totalFiles = getFileCount();
      let rendered = 0;

      const advanceProgress = () => {
        rendered++;
        setRenderProgress(Math.round((rendered / totalFiles) * 100));
      };

      for (let ri = 0; ri < ranges.length; ri++) {
        const range = ranges[ri];
        const regionCtx = range.name ? { regionName: range.name } : {};

        if (options.source === "stems") {
          // Master mix + each track
          setRenderStatus(`Rendering master mix${range.name ? ` (${range.name})` : ""}...`);
          const masterPath = getRenderPath(undefined, 0);
          const desiredMaster = range.name
            ? joinNativePath(options.directory, `${resolveRenderWildcards(options.fileName, { projectName, index: 0, ...regionCtx })}.${options.format}`)
            : masterPath;
          const resolvedMaster = reservePath(desiredMaster, range.name ? `${range.name}-master-${ri + 1}` : "master");
          await renderCurrent({ source: "master", startTime: range.start, endTime: range.end, filePath: resolvedMaster });
          advanceProgress();

          for (let i = 0; i < tracks.length; i++) {
            const track = tracks[i];
            setRenderStatus(`Rendering stem ${i + 1} of ${tracks.length}: ${track.name}${range.name ? ` (${range.name})` : ""}...`);
            const desiredStemPath = joinNativePath(options.directory, `${resolveRenderWildcards(options.fileName, { projectName, trackName: track.name, index: i + 1, ...regionCtx })}.${options.format}`);
            const stemPath = reservePath(desiredStemPath, `${track.name}-${i + 1}${range.name ? `-${range.name}-${ri + 1}` : ""}`);
            await renderCurrent({ source: `stem:${track.id}`, startTime: range.start, endTime: range.end, filePath: stemPath });
            advanceProgress();
          }
        } else if (options.source === "selected_tracks") {
          const tracksToRender = tracks.filter((t) => selectedTrackIds.includes(t.id));
          if (tracksToRender.length === 0) {
            void appDialogs.alert("No tracks selected. Select tracks in the track control panel first.");
            return;
          }
          for (let i = 0; i < tracksToRender.length; i++) {
            const track = tracksToRender[i];
            setRenderStatus(`Rendering track ${i + 1} of ${tracksToRender.length}: ${track.name}...`);
            const desiredTrackPath = joinNativePath(options.directory, `${resolveRenderWildcards(options.fileName, { projectName, trackName: track.name, index: i + 1, ...regionCtx })}.${options.format}`);
            const trackPath = reservePath(desiredTrackPath, `${track.name}-${i + 1}${range.name ? `-${range.name}-${ri + 1}` : ""}`);
            await renderCurrent({ source: `stem:${track.id}`, startTime: range.start, endTime: range.end, filePath: trackPath });
            advanceProgress();
          }
        } else if (options.source === "selected_items" || options.source === "selected_items_master") {
          // Render only selected clips — pass as master with clip filtering
          if (selectedAudioClipIds.length === 0) {
            void appDialogs.alert("No audio items selected. Select one or more audio clips in the timeline first.");
            return;
          }
          setRenderStatus(`Rendering ${selectedAudioClipIds.length} selected audio item(s)${range.name ? ` (${range.name})` : ""}...`);
          // The backend filters to these selected clip IDs and distinguishes
          // direct item output from the master-FX route.
          const source = options.source;
          const desiredItemPath = joinNativePath(options.directory, `${resolveRenderWildcards(options.fileName, { projectName, ...regionCtx })}.${options.format}`);
          const itemPath = reservePath(desiredItemPath, range.name ? `${range.name}-${ri + 1}` : "selected-items");
          await renderCurrent({ source, startTime: range.start, endTime: range.end, filePath: itemPath });
          advanceProgress();
        } else if (options.source === "razor") {
          // Render each razor edit area as a separate file
          if (razorEdits.length === 0) {
            void appDialogs.alert("No razor edit areas defined. Use the razor tool to define areas first.");
            return;
          }
          for (let i = 0; i < razorEdits.length; i++) {
            const razor = razorEdits[i];
            const track = tracks.find((t) => t.id === razor.trackId);
            setRenderStatus(`Rendering razor area ${i + 1} of ${razorEdits.length}...`);
            const desiredRazorPath = joinNativePath(options.directory, `${resolveRenderWildcards(options.fileName, { projectName, trackName: track?.name, index: i + 1 })}.${options.format}`);
            const razorPath = reservePath(desiredRazorPath, `${track?.name || "track"}-${i + 1}`);
            await renderCurrent({ source: `stem:${razor.trackId}`, startTime: razor.start, endTime: razor.end, filePath: razorPath });
            advanceProgress();
          }
        } else {
          // Master mix render
          setRenderStatus(`Rendering master mix${range.name ? ` (${range.name})` : ""}...`);
          const desiredMasterPath = joinNativePath(options.directory, `${resolveRenderWildcards(options.fileName, { projectName, ...regionCtx })}.${options.format}`);
          const masterPath = reservePath(desiredMasterPath, range.name ? `${range.name}-${ri + 1}` : "master");
          await renderCurrent({ source: options.source, startTime: range.start, endTime: range.end, filePath: masterPath });
          advanceProgress();
        }
      }

      // Secondary output pass
      if (secondaryOutputEnabled && renderedFiles.length > 0) {
        setRenderStatus("Rendering secondary output...");
        for (const completedRender of completedRenders) {
          assertCurrent();
          const secondaryPath = await renderSecondary(completedRender, signal);
          if (secondaryPath) renderedFiles.push(secondaryPath);
          assertCurrent();
          advanceProgress();
        }
      }

      // Add to project
      assertCurrent();
      if (addToProjectAfterRender && renderedFiles.length > 0) {
        activeRender.current = null;
        setRenderPhase("finishing");
        setRenderStatus("Adding rendered files to project...");
        await addRenderedToProject(renderedFiles, batch.assertCurrent);
      }

      showToast(
        `Render successful: ${renderedFiles.length} file${renderedFiles.length === 1 ? "" : "s"} saved.`,
        "success",
      );
      setRenderProgress(100);
      setRenderStatus("Complete!");
      onClose();
    } catch (error) {
      if (signal.aborted && error === signal.reason) {
        const completed = renderedFiles.length;
        showToast(completed > 0
          ? `Render cancelled. ${completed} completed file${completed === 1 ? "" : "s"} kept.`
          : "Render cancelled.", "info");
        return;
      }
      console.error("Render failed:", error);
      const detail = error instanceof Error ? error.message : String(error);
      const completedSummary = renderedFiles.length > 0
        ? `\n\n${renderedFiles.length} output file${renderedFiles.length === 1 ? " was" : "s were"} rendered successfully before this later step failed:\n${renderedFiles.join("\n")}`
        : "";
      void appDialogs.alert(`Render did not fully complete: ${detail}${completedSummary}`);
    } finally {
      activeRender.current = null;
      setRenderPhase("idle");
      setRenderProgress(0);
      setRenderStatus("");
      batch.release();
    }
  };

  const handleCancel = () => {
    if (isRendering) return;
    onClose();
  };

  const cancelRender = () => {
    if (!activeRender.current || activeRender.current.signal.aborted) return;
    setRenderPhase("cancelling");
    activeRender.current.abort();
  };

  // Resolved filename preview
  const hasWildcards = options.fileName.includes("$");
  const previewTrack = options.source === "selected_tracks"
    ? tracks.find((track) => selectedTrackIds.includes(track.id))
    : options.source === "razor"
      ? tracks.find((track) => track.id === razorEdits[0]?.trackId)
      : undefined;
  const previewIndex = options.source === "stems" ? 0 : previewTrack ? 1 : undefined;
  const previewRegion = hasWildcards && options.source !== "razor" ? getRenderRanges()[0]?.name : undefined;
  const previewFileName = getResolvedFileName(previewTrack?.name, previewIndex, previewRegion);

  return (
    <Modal
      isOpen={isOpen}
      title="Render to File"
      onClose={handleCancel}
      size="xl"
      fullHeight
      closeOnOverlayClick={!isRendering}
      closeOnEscape={!isRendering}
    >
      <ModalContent>
        <div className="space-y-4">
          <RenderPresetControls disabled={isRendering} />
          {/* Source and Bounds */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              variant="default"
              size="sm"
              fullWidth
              label="Source:"
              options={[
                { value: "master", label: "Master mix" },
                { value: "selected_tracks", label: "Selected tracks (stems)" },
                { value: "stems", label: "Master mix + all stems" },
                { value: "selected_items", label: "Selected audio items" },
                { value: "selected_items_master", label: "Selected audio items via master" },
                { value: "razor", label: "Razor edit areas" },
              ]}
              value={options.source}
              onChange={(val) =>
                setOptions({ ...options, source: val as RenderSource })
              }
              disabled={isRendering}
            />

            <Select
              variant="default"
              size="sm"
              fullWidth
              label="Bounds:"
              options={[
                { value: "entire", label: "Entire project" },
                { value: "custom", label: "Custom time range" },
                { value: "time_selection", label: "Time selection" },
                { value: "project_regions", label: "Project regions" },
                { value: "selected_regions", label: "Selected regions" },
              ]}
              value={options.bounds}
              onChange={(val) => {
                const newBounds = val as RenderBounds;
                const activeSelection = getActiveTimeSelection();
                if (newBounds === "time_selection" && !activeSelection) {
                  showToast("No time selection active. Make a selection on the timeline first.", "info");
                  return;
                }
                const resolved = resolveBoundsRange(newBounds, options.startTime, options.endTime);
                setOptions({
                  ...options,
                  bounds: newBounds,
                  startTime: resolved.startTime,
                  endTime: resolved.endTime,
                });
              }}
              disabled={isRendering}
            />
          </div>

          {/* Time bounds */}
          <div className="bg-daw-darker border border-daw-border rounded p-3">
            <h3 className="text-sm font-medium text-daw-text mb-2">
              Time bounds
            </h3>
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <div className="flex items-center gap-2">
                <span className="text-daw-text-muted">Start:</span>
                <Input
                  type="number"
                  aria-label="Render start (seconds)"
                  variant="transparent"
                  size="xs"
                  fullWidth
                  value={options.startTime.toFixed(3)}
                  onChange={(e) =>
                    setOptions({
                      ...options,
                      startTime: parseFloat(e.target.value),
                    })
                  }
                  step="0.001"
                  className="w-24"
                  inputClassName="min-w-0 tabular-nums"
                  disabled={isRendering || options.bounds !== "custom"}
                />
              </div>

              <div className="flex items-center gap-2">
                <span className="text-daw-text-muted">End:</span>
                <Input
                  type="number"
                  aria-label="Render end (seconds)"
                  variant="transparent"
                  size="xs"
                  fullWidth
                  value={options.endTime.toFixed(3)}
                  onChange={(e) =>
                    setOptions({
                      ...options,
                      endTime: parseFloat(e.target.value),
                    })
                  }
                  step="0.001"
                  className="w-24"
                  inputClassName="min-w-0 tabular-nums"
                  disabled={isRendering || options.bounds !== "custom"}
                />
              </div>

              <div className="flex items-center gap-2">
                <span className="text-daw-text-muted">Length:</span>
                <span className="text-daw-text">{calculateLength()}</span>
              </div>

              <div className="flex items-center gap-2">
                <Checkbox
                  aria-label="Include render tail"
                  checked={options.addTail}
                  onChange={(e) =>
                    setOptions({ ...options, addTail: e.target.checked })
                  }
                  disabled={isRendering}
                />
                <span className="text-daw-text-muted">Tail:</span>
                <Input
                  type="number"
                  aria-label="Render tail (milliseconds)"
                  variant="transparent"
                  size="xs"
                  fullWidth
                  value={options.tailLength.toString()}
                  onChange={(e) =>
                    setOptions({
                      ...options,
                      tailLength: parseInt(e.target.value),
                    })
                  }
                  className="w-20"
                  inputClassName="min-w-0 tabular-nums"
                  disabled={isRendering || !options.addTail}
                />
                <span className="text-daw-text-muted">ms</span>
              </div>
            </div>
          </div>

          {/* Output */}
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-daw-text">Output</h3>

            <div className="flex items-center gap-2">
              <label className="text-sm text-daw-text-muted w-24">
                Directory:
              </label>
              <Input
                type="text"
                variant="default"
                size="sm"
                value={options.directory}
                aria-label="Export directory"
                fullWidth
                onChange={(e) =>
                  setOptions({ ...options, directory: e.target.value })
                }
                className="min-w-0 flex-1"
                disabled={isRendering}
              />
              <Button
                variant="default"
                size="sm"
                onClick={handleBrowseDirectory}
                disabled={isRendering}
              >
                Browse...
              </Button>
            </div>

            <div className="flex items-center gap-2">
              <label className="text-sm text-daw-text-muted w-24">
                File name:
              </label>
              <Input
                type="text"
                variant="default"
                size="sm"
                value={options.fileName}
                aria-label="Export file name"
                fullWidth
                onChange={(e) =>
                  setOptions({ ...options, fileName: e.target.value })
                }
                className="min-w-0 flex-1"
                placeholder="$project"
                disabled={isRendering}
              />
            </div>

            {/* Wildcard reference */}
            <div className="text-[10px] text-daw-text-dim ml-24 pl-2">
              Wildcards: <code className="text-daw-text-muted">$project</code>{" "}
              <code className="text-daw-text-muted">$track</code>{" "}
              <code className="text-daw-text-muted">$region</code>{" "}
              <code className="text-daw-text-muted">$date</code>{" "}
              <code className="text-daw-text-muted">$time</code>{" "}
              <code className="text-daw-text-muted">$index</code>
            </div>

            {/* Resolved filename preview */}
            <div className="flex items-center gap-2">
              <label className="text-sm text-daw-text-muted w-24">
                Render to:
              </label>
              <div className="min-w-0 flex-1 break-all bg-daw-darker border border-daw-border rounded px-3 py-1.5 text-sm text-daw-text-muted">
                {hasWildcards ? (
                  <>
                    <span className="text-daw-text">{previewFileName}</span>
                    <span>.{options.format}</span>
                    {(options.source === "stems" || options.source === "selected_tracks") && (
                      <span className="text-daw-text-dim ml-2">(+ track stems with $track)</span>
                    )}
                  </>
                ) : (
                  getRenderPath()
                )}
              </div>
            </div>
          </div>

          {/* Options */}
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-daw-text">Options</h3>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex items-center gap-2 flex-1">
                <label className="shrink-0 whitespace-nowrap text-sm text-daw-text-muted">
                  Sample rate:
                </label>
                <Select
                  variant="default"
                  size="sm"
                  fullWidth
                  options={[
                    { value: 44100, label: "44100 Hz" },
                    { value: 48000, label: "48000 Hz" },
                    { value: 88200, label: "88200 Hz" },
                    { value: 96000, label: "96000 Hz" },
                    { value: 192000, label: "192000 Hz" },
                  ]}
                  value={options.sampleRate}
                  onChange={(val) =>
                    setOptions({
                      ...options,
                      sampleRate: val as SampleRate,
                    })
                  }
                  disabled={isRendering}
                />
              </div>

              <div className="flex items-center gap-2 flex-1">
                <label className="shrink-0 whitespace-nowrap text-sm text-daw-text-muted">
                  Channels:
                </label>
                <Select
                  variant="default"
                  size="sm"
                  fullWidth
                  options={[
                    { value: "stereo", label: "Stereo" },
                    { value: "mono", label: "Mono" },
                  ]}
                  value={options.channels}
                  onChange={(val) =>
                    setOptions({
                      ...options,
                      channels: val as "stereo" | "mono",
                    })
                  }
                  disabled={isRendering}
                />
              </div>
            </div>
          </div>

          {/* Format Selection */}
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-daw-text">
              Primary output format
            </h3>

            <div className="flex items-center gap-2">
              <label className="text-sm text-daw-text-muted w-24">
                Format:
              </label>
              <Select
                variant="default"
                size="sm"
                fullWidth
                options={[
                  { value: "wav", label: "WAV" },
                  { value: "aiff", label: "AIFF" },
                  { value: "flac", label: "FLAC (Lossless)" },
                  { value: "mp3", label: "MP3" },
                  { value: "ogg", label: "OGG Vorbis" },
                ]}
                value={options.format}
                onChange={(val) => {
                  const fmt = val as AudioFormat;
                  setOptions({
                    ...options,
                    format: fmt,
                    // Reset bit depth for FLAC if coming from 32-bit
                    bitDepth: fmt === "flac" && options.bitDepth === 32 ? 24 : options.bitDepth,
                    dither: isLossyFormat(fmt) ? false : options.dither,
                  });
                }}
                disabled={isRendering}
              />
            </div>

            {/* Bit depth for lossless formats */}
            {!isLossyFormat(options.format) && (
              <div className="flex items-center gap-2">
                <label className="text-sm text-daw-text-muted w-24">
                  Bit depth:
                </label>
                <Select
                  variant="default"
                  size="sm"
                  fullWidth
                  options={
                    options.format === "flac"
                      ? [
                          { value: 16, label: "16-bit" },
                          { value: 18, label: "18-bit precision (24-bit file)" },
                          { value: 20, label: "20-bit precision (24-bit file)" },
                          { value: 22, label: "22-bit precision (24-bit file)" },
                          { value: 24, label: "24-bit" },
                        ]
                      : [
                          { value: 16, label: "16-bit PCM" },
                          { value: 18, label: "18-bit precision (24-bit file)" },
                          { value: 20, label: "20-bit precision (24-bit file)" },
                          { value: 22, label: "22-bit precision (24-bit file)" },
                          { value: 24, label: "24-bit PCM" },
                          { value: 32, label: "32-bit float" },
                        ]
                  }
                  title="Output bit depth"
                  value={options.format === "flac" && options.bitDepth === 32 ? 24 : options.bitDepth}
                  onChange={(val) => {
                    const nextBitDepth = val as BitDepth;
                    setOptions({
                      ...options,
                      bitDepth: nextBitDepth,
                      dither: nextBitDepth === 32 ? false : options.dither,
                    });
                  }}
                  disabled={isRendering}
                />
              </div>
            )}

            {/* MP3 bitrate */}
            {options.format === "mp3" && (
              <div className="flex items-center gap-2">
                <label className="text-sm text-daw-text-muted w-24">
                  Bitrate:
                </label>
                <Select
                  variant="default"
                  size="sm"
                  fullWidth
                  options={[
                    { value: 128, label: "128 kbps" },
                    { value: 192, label: "192 kbps" },
                    { value: 256, label: "256 kbps" },
                    { value: 320, label: "320 kbps (Best)" },
                  ]}
                  value={options.mp3Bitrate}
                  onChange={(val) =>
                    setOptions({ ...options, mp3Bitrate: val as number })
                  }
                  disabled={isRendering}
                />
              </div>
            )}

            {/* OGG quality */}
            {options.format === "ogg" && (
              <div className="flex items-center gap-2">
                <label className="text-sm text-daw-text-muted w-24">
                  Quality:
                </label>
                <Select
                  variant="default"
                  size="sm"
                  fullWidth
                  options={[
                    { value: 3, label: "3 (~112 kbps)" },
                    { value: 5, label: "5 (~160 kbps)" },
                    { value: 6, label: "6 (~192 kbps)" },
                    { value: 7, label: "7 (~224 kbps)" },
                    { value: 8, label: "8 (~256 kbps)" },
                    { value: 10, label: "10 (~500 kbps, Best)" },
                  ]}
                  value={options.oggQuality}
                  onChange={(val) =>
                    setOptions({ ...options, oggQuality: val as number })
                  }
                  disabled={isRendering}
                />
              </div>
            )}

            <div className="flex gap-4 text-sm">
              <Checkbox
                label="Normalize"
                checked={options.normalize}
                onChange={(e) =>
                  setOptions({ ...options, normalize: e.target.checked })
                }
                disabled={isRendering}
              />

              <div className="flex items-center gap-2">
                <Checkbox
                  label="Dither"
                  checked={options.dither}
                  onChange={(e) =>
                    setOptions({ ...options, dither: e.target.checked })
                  }
                  disabled={isRendering || options.bitDepth === 32 || isLossyFormat(options.format)}
                />
                {options.dither && (
                  <Select
                    options={ditherOptions}
                    title="Dither mode"
                    value={activeDitherType(ditherType)}
                    onChange={(v) => setDitherType(activeDitherType(v))}
                    disabled={isRendering || options.bitDepth === 32 || isLossyFormat(options.format)}
                    size="sm"
                  />
                )}
              </div>
            </div>

          </div>

          {/* Secondary Output Format */}
          <div className="bg-daw-darker border border-daw-border rounded p-3 space-y-2">
            <div className="flex items-center gap-2">
              <Checkbox
                label="Secondary output"
                checked={secondaryOutputEnabled}
                onChange={(e) => useDAWStore.getState().setSecondaryOutputEnabled(e.target.checked)}
                disabled={isRendering}
              />
            </div>
            {secondaryOutputEnabled && (
              <div className="flex items-center gap-4 ml-6">
                <Select
                  variant="default"
                  size="xs"
                  options={[
                    { value: "mp3", label: "MP3" },
                    { value: "ogg", label: "OGG" },
                    { value: "flac", label: "FLAC" },
                    { value: "wav", label: "WAV" },
                    { value: "aiff", label: "AIFF" },
                  ]}
                  value={secondaryOutputFormat}
                  onChange={(v) => useDAWStore.getState().setSecondaryOutputFormat(v as string)}
                  disabled={isRendering}
                />
                <Select
                  variant="default"
                  size="xs"
                  options={[
                    { value: 16, label: "16-bit" },
                          { value: 18, label: "18-bit precision (24-bit file)" },
                          { value: 20, label: "20-bit precision (24-bit file)" },
                          { value: 22, label: "22-bit precision (24-bit file)" },
                    { value: 24, label: "24-bit" },
                    { value: 32, label: "32-bit" },
                  ]}
                  title="Secondary bit depth"
                  value={secondaryOutputBitDepth}
                  onChange={(v) => useDAWStore.getState().setSecondaryOutputBitDepth(v as number)}
                  disabled={isRendering}
                />
              </div>
            )}
          </div>

          {/* Post-render options */}
          <div className="flex gap-4 text-sm">
            <Checkbox
              label="Add to project after render"
              checked={addToProjectAfterRender}
              onChange={(e) => useDAWStore.getState().setAddToProjectAfterRender(e.target.checked)}
              disabled={isRendering}
            />
          </div>

          {/* Progress Bar */}
          {isRendering && (
            <div className="space-y-2">
              <div className="text-sm text-daw-text-muted" role="status">
                {renderPhase === "cancelling" ? "Cancelling render…" : `${renderStatus} ${renderProgress}%`}
              </div>
              <div className="w-full bg-daw-darker rounded-full h-2">
                <div
                  className="bg-blue-500 h-2 rounded-full transition-all duration-300"
                  style={{ width: `${renderProgress}%` }}
                />
              </div>
            </div>
          )}
        </div>
          <RenderMetadataControls format={options.format}
            secondaryFormat={secondaryOutputEnabled ? secondaryOutputFormat : undefined} disabled={isRendering} />
      </ModalContent>

      <ModalFooter>
        <Button
          variant="secondary"
          size="md"
          onClick={isRendering ? cancelRender : handleCancel}
          disabled={renderPhase === "cancelling" || renderPhase === "finishing"}
        >
          {isRendering ? "Cancel render" : "Cancel"}
        </Button>
        <Button
          variant="default"
          size="md"
          onClick={async () => {
            const added=await useDAWStore.getState().addToRenderQueue({
              ...options,
              projectName,
              metadata: { ...renderMetadata },
              tracks: tracks.map(({ id, name }) => ({ id, name })),
              selectedTrackIds: [...selectedTrackIds],
              selectedClipIds: [...selectedAudioClipIds],
              regions: regions.map((region) => ({ ...region })),
              selectedRegionIds: [...selectedRegionIds],
              razorEdits: razorEdits.map(({ trackId, start, end }) => ({ trackId, start, end })),
              ditherType: useDAWStore.getState().ditherType,
              secondaryOutputEnabled,
              secondaryOutputFormat,
              secondaryOutputBitDepth,
            });
            if(added)onClose();
          }}
          disabled={
            isRendering
            || !options.directory
            || !options.fileName
            || (secondaryOutputEnabled && secondaryOutputFormat === options.format)
          }
        >
          Add to Queue
        </Button>
        <Button
          variant="primary"
          size="md"
          onClick={handleRender}
          disabled={isRendering || !options.directory || !options.fileName}
        >
          {isRendering
            ? "Rendering..."
            : `Render ${getFileCount()} file${getFileCount() > 1 ? "s" : ""}`}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
