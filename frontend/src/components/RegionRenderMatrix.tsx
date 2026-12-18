import { appDialogs } from "../services/appDialogs";
import { useMemo, useState } from "react";
import { useDAWStore } from "../store/useDAWStore";
import { useShallow } from "zustand/react/shallow";
import { nativeBridge } from "../services/NativeBridge";
import { prepareForManualRender } from "../utils/renderPreparation";
import { joinNativePath } from "../utils/nativePath";
import { reserveUniqueRenderPath, resolveRenderWildcards } from "../utils/renderJobPlanning";
import {
  Button,
  Input,
  Select,
  Modal,
  ModalHeader,
  ModalContent,
  ModalFooter,
} from "./ui";

interface RegionRenderMatrixProps {
  isOpen: boolean;
  onClose: () => void;
}

const cellKey = (trackId: string, regionId: string) => `${trackId}:${regionId}`;

/**
 * Region Render Matrix — renders intersections of tracks × regions.
 * Each checked cell produces one file.
 */
export function RegionRenderMatrix({ isOpen, onClose }: RegionRenderMatrixProps) {
  const { tracks, regions, syncClipsWithBackend, projectName } = useDAWStore(
    useShallow((s) => ({
      tracks: s.tracks,
      regions: s.regions,
      syncClipsWithBackend: s.syncClipsWithBackend,
      projectName: s.projectName,
    }))
  );

  // Matrix: key = "trackId:regionId", value = checked
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [directory, setDirectory] = useState("");
  const [filePattern, setFilePattern] = useState("$project_$track_$region");
  const [format, setFormat] = useState<"wav" | "aiff" | "flac" | "mp3">("wav");
  const [bitDepth, setBitDepth] = useState(24);
  const [mp3Bitrate, setMp3Bitrate] = useState(320);
  const [isRendering, setIsRendering] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState("");

  const toggleCell = (trackId: string, regionId: string) => {
    const key = cellKey(trackId, regionId);
    setChecked((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const selectAll = () => {
    const all: Record<string, boolean> = {};
    for (const t of tracks) {
      for (const r of regions) {
        all[cellKey(t.id, r.id)] = true;
      }
    }
    setChecked(all);
  };

  const selectNone = () => setChecked({});

  const jobs = useMemo(() => {
    const selected = [];
    for (const track of tracks) {
      for (const region of regions) {
        if (checked[cellKey(track.id, region.id)]) selected.push({ track, region });
      }
    }
    return selected;
  }, [checked, regions, tracks]);
  const checkedCount = jobs.length;

  const resolveFilename = (trackName: string, regionName: string, index: number) => {
    return resolveRenderWildcards(filePattern, {
      projectName,
      trackName,
      regionName,
      index,
    });
  };

  const handleBrowse = async () => {
    try {
      const path = await nativeBridge.showRenderSaveDialog("matrix_render", format);
      if (path) {
        const lastSlash = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
        if (lastSlash >= 0) setDirectory(path.substring(0, lastSlash));
      }
    } catch { /* ignore */ }
  };

  const handleRender = async () => {
    if (jobs.length === 0) return;

    setIsRendering(true);
    setProgress(0);

    try {
      await prepareForManualRender(syncClipsWithBackend, "region-render-matrix");
      const reservedPaths = new Set<string>();

      for (let i = 0; i < jobs.length; i++) {
        const { track, region } = jobs[i];
        const fileName = resolveFilename(track.name, region.name, i + 1);
        const filePath = reserveUniqueRenderPath(
          joinNativePath(directory, `${fileName}.${format}`),
          `${track.name}-${region.name}-${i + 1}`,
          reservedPaths,
        );
        setStatus(`Rendering ${i + 1}/${jobs.length}: ${track.name} × ${region.name}`);

        const success = await nativeBridge.renderProject({
          source: `stem:${track.id}`,
          startTime: region.startTime,
          endTime: region.endTime,
          filePath,
          format,
          sampleRate: 44100,
          bitDepth: format === "mp3" ? mp3Bitrate : bitDepth,
          channels: 2,
          normalize: false,
          addTail: false,
          tailLength: 0,
          includeMetronome: false,
        });
        if (!success) {
          throw new Error(`Audio engine rejected "${filePath}".`);
        }

        setProgress(Math.round(((i + 1) / jobs.length) * 100));
      }

      setStatus("Complete!");
      setTimeout(() => {
        onClose();
        setIsRendering(false);
        setProgress(0);
        setStatus("");
      }, 500);
    } catch (error) {
      void appDialogs.alert("Render failed: " + error);
      setIsRendering(false);
      setProgress(0);
      setStatus("");
    }
  };

  if (regions.length === 0 || tracks.length === 0) {
    return (
      <Modal isOpen={isOpen} onClose={onClose} size="md">
        <ModalHeader title="Region Render Matrix" onClose={onClose} />
        <ModalContent>
          <p className="text-sm text-daw-text-muted py-4">
            {regions.length === 0
              ? "No regions defined. Add regions to your project first."
              : "No tracks in project."}
          </p>
        </ModalContent>
        <ModalFooter>
          <Button variant="default" size="md" onClick={onClose}>Close</Button>
        </ModalFooter>
      </Modal>
    );
  }

  return (
    <Modal isOpen={isOpen} onClose={onClose} size="xl" closeOnOverlayClick={!isRendering} closeOnEscape={!isRendering}>
      <ModalHeader title="Region Render Matrix" onClose={onClose} />
      <ModalContent>
        <div className="space-y-3">
          {/* Matrix grid */}
          <div className="overflow-auto max-h-64 border border-daw-border rounded">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-daw-panel sticky top-0">
                  <th className="text-left p-1.5 text-daw-text-muted border-b border-daw-border min-w-[120px]">Track \ Region</th>
                  {regions.map((r) => (
                    <th key={r.id} className="p-1.5 text-daw-text-muted border-b border-daw-border text-center min-w-[80px]">
                      {r.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tracks.map((t) => (
                  <tr key={t.id} className="hover:bg-daw-surface/50">
                    <td className="p-1.5 text-daw-text border-b border-daw-border/50 truncate max-w-[150px]">
                      <span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ backgroundColor: t.color }} />
                      {t.name}
                    </td>
                    {regions.map((r) => (
                      <td key={r.id} className="p-1.5 text-center border-b border-daw-border/50">
                        <input
                          type="checkbox"
                          checked={!!checked[cellKey(t.id, r.id)]}
                          onChange={() => toggleCell(t.id, r.id)}
                          disabled={isRendering}
                          className="accent-daw-accent"
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Select all / none */}
          <div className="flex items-center gap-2 text-xs">
            <Button variant="default" size="xs" onClick={selectAll} disabled={isRendering}>Select All</Button>
            <Button variant="default" size="xs" onClick={selectNone} disabled={isRendering}>Select None</Button>
            <span className="text-daw-text-muted ml-2">{checkedCount} file(s) to render</span>
          </div>

          {/* Output settings */}
          <div className="flex items-center gap-2">
            <label htmlFor="region-render-directory" className="w-16 shrink-0 text-xs text-daw-text-muted">Directory</label>
            <Input id="region-render-directory" size="xs" value={directory} onChange={(e) => setDirectory(e.target.value)} fullWidth className="min-w-0 flex-1" title={directory || undefined} disabled={isRendering} />
            <Button className="shrink-0" variant="default" size="xs" onClick={handleBrowse} disabled={isRendering}>Browse</Button>
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="region-render-pattern" className="w-16 shrink-0 text-xs text-daw-text-muted">Pattern</label>
            <Input id="region-render-pattern" size="xs" value={filePattern} onChange={(e) => setFilePattern(e.target.value)} fullWidth className="min-w-0 flex-1" disabled={isRendering} />
          </div>
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-xs text-daw-text-muted">Format:</span>
              <Select size="xs" aria-label="Format" options={[{ value: "wav", label: "WAV" }, { value: "aiff", label: "AIFF" }, { value: "flac", label: "FLAC" }, { value: "mp3", label: "MP3" }]} value={format} onChange={(v) => {
                const nextFormat = v as typeof format;
                setFormat(nextFormat);
                if (nextFormat === "flac" && bitDepth === 32) setBitDepth(24);
              }} disabled={isRendering} />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-daw-text-muted">{format === "mp3" ? "Bitrate:" : "Bit depth:"}</span>
              {format === "mp3" ? (
                <Select size="xs" aria-label="Bitrate" options={[{ value: 128, label: "128 kbps" }, { value: 192, label: "192 kbps" }, { value: 256, label: "256 kbps" }, { value: 320, label: "320 kbps" }]} value={mp3Bitrate} onChange={(v) => setMp3Bitrate(v as number)} disabled={isRendering} />
              ) : (
                <Select size="xs" aria-label="Bit depth" options={format === "flac" ? [{ value: 16, label: "16-bit" }, { value: 24, label: "24-bit" }] : [{ value: 16, label: "16-bit" }, { value: 24, label: "24-bit" }, { value: 32, label: "32-bit" }]} value={bitDepth} onChange={(v) => setBitDepth(v as number)} disabled={isRendering} />
              )}
            </div>
          </div>

          {/* Preview */}
          {checkedCount > 0 && (
            <div className="text-[10px] text-daw-text-dim">
              Preview: {resolveFilename(jobs[0].track.name, jobs[0].region.name, 1)}.{format}
            </div>
          )}

          {/* Progress */}
          {isRendering && (
            <div className="space-y-1">
              <div className="text-xs text-daw-text-muted">{status} — {progress}%</div>
              <div className="w-full bg-daw-darker rounded-full h-1.5">
                <div className="bg-blue-500 h-1.5 rounded-full transition-all duration-300" style={{ width: `${progress}%` }} />
              </div>
            </div>
          )}
        </div>
      </ModalContent>
      <ModalFooter>
        <Button variant="secondary" size="md" onClick={onClose} disabled={isRendering}>Cancel</Button>
        <Button variant="primary" size="md" onClick={handleRender} disabled={isRendering || checkedCount === 0 || !directory}>
          {isRendering ? "Rendering..." : `Render ${checkedCount} file${checkedCount !== 1 ? "s" : ""}`}
        </Button>
      </ModalFooter>
    </Modal>
  );
}
