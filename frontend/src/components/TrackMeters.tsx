import { memo, useMemo, type CSSProperties } from "react";
import { createTrackMeterSelector } from "../utils/trackStateSelectors";
import { useShallow } from "zustand/react/shallow";
import { useDAWStore, type Track } from "../store/useDAWStore";
import { useElementVisibility } from "../hooks/useElementVisibility";
import { resolveTrackMeterPresentation } from "../utils/trackMeterPresentation";
import { nativeBridge } from "../services/NativeBridge";
import { monitorsAudioInput, useAudioMonitoring } from "../store/audioMonitoring";
import { PeakMeter } from "./PeakMeter";
import { MasterPeakMeterCluster } from "./MasterPeakMeterCluster";
import "./TrackMeters.css";

type Props = { track: Pick<Track, "id" | "name" | "type" | "armed" | "monitorEnabled" | "monitorAutoOff">; isMaster?: boolean };

export const ChannelMeter = memo(function ChannelMeter({ track, isMaster = false }: Props) {
  const mode = useAudioMonitoring(state => state.mode);
  const dry = track.type === "audio" && track.armed && !monitorsAudioInput(mode, true, track.monitorEnabled, track.monitorAutoOff);
  const { ref, visible } = useElementVisibility<HTMLDivElement>();
  const select = useMemo(createTrackMeterSelector, []);
  const { level, midi, clipping } = useDAWStore(useShallow(s => select(s, track.id, visible)));
  const presentation = resolveTrackMeterPresentation(level, midi, track.armed, track.type);
  const reset = () => { void nativeBridge.resetMeterClip(track.id); };
  return <div ref={ref} className="shrink-0 h-full">
    {isMaster ? <MasterPeakMeterCluster level={level} clipping={clipping} onReset={reset} visibility={visible} />
      : <PeakMeter visibility={visible} level={level} midiInputLevel={presentation.normalizedLevel} meterSource={presentation.source}
        ariaLabel={`${track.name} meter: ${presentation.source === "midi_input" ? "MIDI input activity" : dry ? "audio input" : "audio output"}`}
        stereo clipping={clipping} onReset={reset} scaleMode="extended" showThresholdLine />}
  </div>;
});

export const TrackActivityMeter = memo(function TrackActivityMeter({ track }: Props) {
  const { ref, visible } = useElementVisibility<HTMLDivElement>();
  const select = useMemo(createTrackMeterSelector, []);
  const { level, midi } = useDAWStore(useShallow(s => select(s, track.id, visible, false)));
  const presentation = resolveTrackMeterPresentation(level, midi, track.armed, track.type);
  const value = presentation.normalizedLevel;
  const dbNorm = value > .001 ? Math.max(0, (20 * Math.log10(value) + 60) / 72) : 0;
  const height = Math.min(100, (presentation.source === "midi_input" ? value : dbNorm) * 100);
  const color = dbNorm > .92 ? "#ef4444" : dbNorm > .85 ? "#facc15" : "#16a34a";
  return <div ref={ref} className="w-2 pt-1 bg-neutral-900 flex flex-col-reverse border-l border-neutral-800 shrink-0 mr-1"
    data-meter-source={presentation.source}>
    <div className={`track-activity-fill w-full transition-[height] duration-75 ${track.armed && value > .01 ? "animate-pulse" : ""}`}
      style={{ "--activity-height": `${height}%`, "--activity-color": color } as CSSProperties} />
  </div>;
});
