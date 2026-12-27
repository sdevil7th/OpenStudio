import { useEffect, useRef, useState, type ReactNode } from "react";
import { openModelSetup } from "../services/aiSetup";
import { useHubModelStatus } from "../services/hubModels";
import { emptyMediaPreview, MediaPreviewController } from "../services/mediaPreview";
import { nativeBridge } from "../services/NativeBridge";
import { recheckProductionTask, useProductionJob } from "../services/productionJobs";
import { assertCurrentSong, generateYuE2Song, insertYuE2Song, songProblem, type SongRequest, type YuE2Song } from "../services/yue2";
import { useDAWStore } from "../store/useDAWStore";
import { hardwareGuidance } from "../utils/aiHardwareGuidance";
import { QwenDraftPanel } from "./QwenDraftPanel";
import { Button, Input, Modal, ModalContent, ModalFooter, NativeSelect, Textarea } from "./ui";

interface Props {
  onClose: () => void;
  modelPicker: (busy: boolean) => ReactNode;
}

export function YuE2SongEditor({ onClose, modelPicker }: Props) {
  const model = useHubModelStatus("yue2");
  const hardware = useDAWStore(s => s.aiToolsStatus.hardware);
  const job = useProductionJob();
  const [style, setStyle] = useState("");
  const [lyrics, setLyrics] = useState("");
  const [abc, setAbc] = useState("");
  const [plan, setPlan] = useState<SongRequest["plan"]>("full");
  const [device, setDevice] = useState<SongRequest["device"]>("auto");
  const [seed, setSeed] = useState("-1");
  const [song, setSong] = useState<YuE2Song>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const [inserting, setInserting] = useState(false);
  const [preview, setPreview] = useState(emptyMediaPreview);
  const audition = useRef<MediaPreviewController | null>(null);
  const running = useRef<AbortController | null>(null);
  const active = !!pending && job.busy && job.requestId === pending;
  const busy = !!pending || inserting;
  const request = { style, lyrics, abc, plan, device, seed: seed.trim() ? Number(seed) : NaN };
  const problem = songProblem(request);
  const playing = preview.state === "playing" || preview.state === "loading";

  useEffect(() => {
    const player = new MediaPreviewController(nativeBridge, setPreview);
    audition.current = player;
    const timer = setInterval(() => void player.poll(), 250);
    return () => {
      running.current?.abort();
      running.current = null;
      clearInterval(timer);
      player.dispose();
      audition.current = null;
    };
  }, []);

  async function generate() {
    if (running.current || inserting || !model.ready || problem) return;
    const controller = new AbortController();
    running.current = controller;
    setError("");
    void audition.current?.stop();
    try {
      const result = await generateYuE2Song(request, controller.signal, setPending);
      if (running.current === controller) setSong(result);
    } catch (reason) {
      if (running.current === controller)
        setError(controller.signal.aborted ? "Song generation cancelled." : reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (running.current === controller) {
        running.current = null;
        setPending("");
      }
    }
  }

  function listen() {
    if (!song) return;
    try {
      assertCurrentSong(song);
      if (playing) void audition.current?.stop();
      else void audition.current?.start(song.filePath);
    } catch (reason) {
      setError(String(reason));
    }
  }

  async function insert() {
    if (!song || busy) return;
    const start = useDAWStore.getState().transport.currentTime;
    setError("");
    setInserting(true);
    try {
      await audition.current?.stop();
      if (!audition.current) return;
      await insertYuE2Song(song, start);
      if (audition.current) onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setInserting(false);
    }
  }

  return <Modal isOpen title="AI Generation" size="xl" fullHeight
    onClose={() => { if (!busy) onClose(); }} closeOnEscape={!busy} closeOnOverlayClick={false} showCloseButton={!busy}>
    <ModalContent>
      <div className="space-y-4" data-qa="yue2-song-editor">
        <div className="grid items-end gap-3 sm:grid-cols-2">
          {modelPicker(busy || job.busy)}
          <p className="text-xs text-daw-text-secondary">YuE2 by M-A-P · CC BY-NC 4.0 · Noncommercial use only. Attribution required.</p>
        </div>
        <p className="text-sm">Describe a song and listen to it before adding it on a new audio track. The current AI track stays as it is.</p>
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          <QwenDraftPanel onLyrics={setLyrics} onStyle={setStyle}/>
          <Textarea label="Style" rows={2} fullWidth value={style} maxLength={1000}
            placeholder="Describe the instruments, mood and tempo" onChange={event => setStyle(event.target.value)}/>
          <Textarea label="Lyrics (optional)" rows={6} fullWidth value={lyrics} maxLength={8000}
            placeholder="Enter your own lyrics. Use [Verse] and [Chorus] to label sections." onChange={event => setLyrics(event.target.value)}/>
          <NativeSelect label="Processing device" value={device} fullWidth
            onChange={value => setDevice(value as SongRequest["device"])}
            options={[{ value: "auto", label: "Automatic" }, { value: "cpu", label: "CPU (slower, uses system memory)" }]}/>
          <p className="text-xs leading-5 text-daw-text-secondary">{device === "cpu"
            ? "This song will use the CPU. A full song can take a long time."
            : hardwareGuidance("yue2", hardware, "original", model)}</p>
          <details className="space-y-3">
            <summary>Score and seed</summary>
            <div className="grid gap-3 sm:grid-cols-2">
              <NativeSelect label="Musical plan" value={plan} fullWidth onChange={value => setPlan(value as SongRequest["plan"])}
                options={[{ value: "full", label: "Full score" }, { value: "melody", label: "Melody only" },
                  { value: "off", label: "Skip score planning" }]}/>
              <Input type="number" label="Seed" value={seed} min={-1} max={2147483647} step={1} fullWidth
                helperText="Use −1 for a random seed." onChange={event => setSeed(event.target.value)}/>
            </div>
            <Textarea label="ABC notation (optional)" rows={4} fullWidth value={abc} maxLength={8000}
              placeholder="Paste your own score in ABC notation" onChange={event => setAbc(event.target.value)}/>
          </details>
        </fieldset>
        {song && !pending && <section aria-label="Last generated song" className="space-y-2 rounded border border-daw-accent/30 bg-daw-accent/5 p-3">
          <p>Last generated song · {song.duration.toFixed(1)} s · Seed {song.seed}
            {song.device && " · " + (song.device === "rocm" ? "AMD ROCm" : song.device.toUpperCase())}
            {song.decoderDevice === "cpu" && song.device === "rocm" && " · CPU decoding"}
          </p>
          {song.truncated && <p role="alert">YuE2 reached a generation limit. Check the ending before adding this song.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={inserting} onClick={listen}>{playing ? "Stop preview" : "Preview song"}</Button>
            {playing && <span className="text-xs">{preview.position.toFixed(1)} s</span>}
            <Button disabled={inserting || job.busy} onClick={() => void insert()}>Add at playhead on a new track</Button>
          </div>
          {preview.error && <p role="alert">{preview.error}</p>}
        </section>}
      </div>
    </ModalContent>
    <ModalFooter>
      <div className="mr-auto min-w-0 flex-1 basis-48 text-xs text-daw-text-secondary">
        <span role="status">{active ? job.phase : inserting ? "Adding to timeline…" : model.checking ? "Checking YuE2…"
          : model.ready ? problem || "Ready for local generation." : "Set up YuE2 before generating."}</span>
        {(error || model.error || (active && job.error)) && <p role="alert">{error || model.error || job.error}</p>}
      </div>
      <Button disabled={busy} onClick={onClose}>Close</Button>
      {active && job.error && <Button onClick={() => void recheckProductionTask()}>Recheck generation</Button>}
      {active ? <Button variant="danger" onClick={() => running.current?.abort()}>Cancel generation</Button>
        : model.ready ? <Button variant="primary" disabled={busy || job.busy || !!problem}
            onClick={() => void generate()}>{song ? "Generate again" : "Generate song"}</Button>
          : <Button variant="primary" disabled={busy || job.busy || model.checking}
              onClick={() => openModelSetup("yue2")}>Set up YuE2 in AI Tools</Button>}
    </ModalFooter>
  </Modal>;
}
