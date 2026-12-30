import { createStateFieldSelector } from "../utils/stateFieldSelector";
import { useState, useEffect, useMemo, memo } from "react";
import classNames from "classnames";
import { useShallow } from "zustand/shallow";
import {
  SkipBack,
  Circle,
  Play,
  Square,
  Pause,
  Repeat,
  Settings,
} from "lucide-react";
import { useDAWStore } from "../store/useDAWStore";
import { registerScopedActionExecutor } from "../store/actionRegistry";
import { MetronomeSettings } from "./MetronomeSettings";
import { MetronomeControls } from "./MetronomeControls";
import { PracticeTimerStatus } from "./PracticeTimer";
import { Button, Input, TimeSignatureInput } from "./ui";
import { getEffectiveShortcutLabel } from "../utils/inputProfileHelp";

function formatSMPTE(seconds: number, frameRate: number): string {
  const totalFrames = Math.floor(seconds * frameRate);
  const ff = totalFrames % Math.round(frameRate);
  const totalSecs = Math.floor(totalFrames / Math.round(frameRate));
  const ss = totalSecs % 60;
  const totalMins = Math.floor(totalSecs / 60);
  const mm = totalMins % 60;
  const hh = Math.floor(totalMins / 60);
  return `${hh.toString().padStart(2, "0")}:${mm
    .toString()
    .padStart(2, "0")}:${ss.toString().padStart(2, "0")}:${ff
    .toString()
    .padStart(2, "0")}`;
}

function formatClockTime(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${mins}:${secs.toString().padStart(2, "0")}.${ms
    .toString()
    .padStart(3, "0")}`;
}

function formatMusicalPosition(
  seconds: number,
  tempo: number,
  beatsPerBar: number,
): string {
  const beatsPerSecond = tempo / 60;
  const totalBeats = seconds * beatsPerSecond;
  const bars = Math.floor(totalBeats / beatsPerBar) + 1;
  const beats = Math.floor(totalBeats % beatsPerBar) + 1;
  const ticks = Math.floor((totalBeats % 1) * 100);
  return `${bars}.${beats}.${ticks.toString().padStart(2, "0")}`;
}

const DualTimeDisplay = memo(function DualTimeDisplay() {
  const currentTime = useDAWStore(useShallow((state) => state.transport.currentTime));
  const tempo = useDAWStore(useShallow((state) => state.transport.tempo));
  const timeSignature = useDAWStore(useShallow((state) => state.timeSignature));
  const timecodeMode = useDAWStore(useShallow((state) => state.timecodeMode));
  const smpteFrameRate = useDAWStore(useShallow((state) => state.smpteFrameRate));

  const cycleTimecodeMode = () => {
    const modes: Array<"time" | "beats" | "smpte"> = [
      "time",
      "beats",
      "smpte",
    ];
    const idx = modes.indexOf(timecodeMode);
    useDAWStore.getState().setTimecodeMode(modes[(idx + 1) % modes.length]);
  };

  const beats = formatMusicalPosition(
    currentTime,
    tempo,
    timeSignature.numerator,
  );
  const primaryText =
    timecodeMode === "beats"
      ? beats
      : timecodeMode === "smpte"
        ? formatSMPTE(currentTime, smpteFrameRate)
        : formatClockTime(currentTime);
  const secondaryText =
    timecodeMode === "beats" ? formatClockTime(currentTime) : beats;
  const primaryClass =
    timecodeMode === "beats"
      ? "text-sky-500"
      : timecodeMode === "smpte"
        ? "text-amber-500 font-mono"
        : "text-emerald-500";

  return (
    <div
      className="bg-neutral-950 px-3 py-1 rounded min-w-[132px] cursor-pointer select-none tabular-nums flex flex-col items-center"
      onClick={cycleTimecodeMode}
      title="Click to cycle time display format"
      aria-live="polite"
      aria-label={`Primary position ${primaryText}; secondary position ${secondaryText}`}
    >
      <span className={`text-sm leading-tight ${primaryClass}`}>
        {primaryText}
      </span>
      <span className="text-[10px] leading-tight text-neutral-500">
        {secondaryText}
      </span>
    </div>
  );
});

export function TransportBar() {
  const [selectTransportBarControls] = useState(() => createStateFieldSelector<ReturnType<typeof useDAWStore.getState>>()({
    tracks: (state) => state.tracks,
    play: (state) => state.play,
    toggleRecord: (state) => state.toggleRecord,
    pause: (state) => state.pause,
    stop: (state) => state.stop,
    toggleLoop: (state) => state.toggleLoop,
    setTempo: (state) => state.setTempo,
    tapTempo: (state) => state.tapTempo,
    goToStart: (state) => state.goToStart,
    keyboardShortcutProfileId: (state) => state.keyboardShortcutProfileId,
    customShortcuts: (state) => state.customShortcuts,
    timeSignature: (state) => state.timeSignature,
    setTimeSignature: (state) => state.setTimeSignature,
  }));
  const [selectTransportBarRecording] = useState(() => createStateFieldSelector<ReturnType<typeof useDAWStore.getState>>()({
    isRecording: (state) => state.transport.isRecording,
    isPreparingToRecord: (state) => state.isPreparingToRecord,
  }));

  const {
    tracks,
    play,
    toggleRecord,
    pause,
    stop,
    toggleLoop,
    setTempo,
    tapTempo,
    goToStart,
    keyboardShortcutProfileId,
    customShortcuts,
    timeSignature,
    setTimeSignature,
  } = useDAWStore(
    useShallow(selectTransportBarControls),
  );

  const isPlaying = useDAWStore(useShallow((state) => state.transport.isPlaying));
  const isPaused = useDAWStore(useShallow((state) => state.transport.isPaused));
  const { isRecording, isPreparingToRecord } = useDAWStore(useShallow(selectTransportBarRecording));
  const tempo = useDAWStore(useShallow((state) => state.transport.tempo));
  const loopEnabled = useDAWStore(useShallow((state) => state.transport.loopEnabled));
  const recordMode = useDAWStore(useShallow((state) => state.recordMode));
  const rippleMode = useDAWStore(useShallow((state) => state.rippleMode));

  const shortcuts = useMemo(() => ({
    start: getEffectiveShortcutLabel("transport.rewind", "1"),
    record: getEffectiveShortcutLabel("transport.record", "R"),
    play: getEffectiveShortcutLabel("transport.play", "Space"),
    loop: getEffectiveShortcutLabel("transport.loop", "L"),
  }), [keyboardShortcutProfileId, customShortcuts]);

  const learnTempo=useDAWStore(s=>s.transport.tempoIntent==='unset'&&!s.tempoMarkers.length&&s.tracks.every(t=>!t.clips.length&&!t.midiClips.length))
  const [tempTempo, setTempTempo] = useState(tempo.toString());
  const [showMetronomeSettings, setShowMetronomeSettings] = useState(false);

  useEffect(() => registerScopedActionExecutor(
    { kind: "application" },
    (actionId) => {
      if (actionId !== "transport.metronomeSettings") return "unmatched";
      setShowMetronomeSettings(true);
      return "handled";
    },
    ["transport.metronomeSettings"],
  ), []);

  useEffect(() => {
    setTempTempo(tempo.toString());
  }, [tempo]);

  const handlePlay = async () => {
    if (!isPlaying || isPaused) {
      await play();
    }
  };

  const handleRecord = async () => {
    await toggleRecord();
  };

  const handleStop = async () => {
    await stop();
  };

  const handlePause = () => {
    if (isPlaying && !isPaused) {
      pause();
    }
  };

  const handleGoToStart = async () => {
    await goToStart();
  };

  const handleTempoBlur = (event: React.FocusEvent<HTMLInputElement>) => {
    if (!event.currentTarget.dataset.edited) return;
    delete event.currentTarget.dataset.edited;
    const newTempo = parseFloat(tempTempo);
    if (isNaN(newTempo) || newTempo < 20 || newTempo > 400) {
      setTempTempo(tempo.toString());
    } else {
      setTempo(newTempo);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.currentTarget.dataset.edited="1";
      (e.target as HTMLInputElement).blur();
    }
  };

  const hasArmedTracks = tracks.some((track) => track.armed);

  const getStatusText = () => {
    if (isPreparingToRecord) return "Preparing recording";
    if (isRecording) return "Recording";
    if (isPlaying) return "Playing";
    if (isPaused) return "Paused";
    return "Stopped";
  };

  return (
    <>
      <div className="min-h-10 flex-wrap gap-x-3 gap-y-1 py-1 bg-neutral-900 border-t border-neutral-700 border-b border-b-neutral-950 flex items-center px-4 justify-between shrink-0">
        <div className="flex items-center gap-2 font-mono">
          <DualTimeDisplay />
          <div
            className={classNames("text-xs px-2 flex items-center gap-1.5", {
              "text-red-500": isRecording,
              "text-neutral-500": !isRecording,
            })}
            aria-live="polite"
            role="status"
            aria-label={`Transport status: ${getStatusText()}`}
          >
            {isRecording && (
              <span
                className="inline-block w-2 h-2 rounded-full bg-red-500 recording-dot"
                aria-hidden="true"
              />
            )}
            [{getStatusText()}]
          </div>
          {recordMode !== "normal" && (
            <span className="text-xs px-1.5 py-0.5 rounded bg-red-900/50 text-red-400 uppercase">
              {recordMode}
            </span>
          )}
          {rippleMode !== "off" && (
            <span className="text-xs px-1.5 py-0.5 rounded bg-blue-900/50 text-blue-400">
              Ripple: {rippleMode === "per_track" ? "Track" : "All"}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="default"
            size="icon-lg"
            onClick={handleGoToStart}
            title={`Go to Start (${shortcuts.start})`}
            aria-label="Go to Start"
          >
            <SkipBack size={16} />
          </Button>
          <Button
            variant="danger"
            size="icon-lg"
            active={isRecording}
            disabled={!hasArmedTracks && !isRecording && !isPreparingToRecord}
            onClick={handleRecord}
            title={isPreparingToRecord ? "Cancel recording preparation" : isRecording || hasArmedTracks ? `Record (${shortcuts.record})` : "Arm a track to record"}
            aria-label={isPreparingToRecord ? "Cancel recording preparation" : isRecording || hasArmedTracks ? "Record" : "Arm a track to record"}
          >
            <Circle size={16} fill="currentColor" />
          </Button>
          <Button
            variant="success"
            size="icon-lg"
            active={isPlaying && !isRecording}
            disabled={isPreparingToRecord || (isPlaying && !isPaused)}
            onClick={handlePlay}
            title={`Play (${shortcuts.play})`}
            aria-label="Play"
          >
            <Play size={16} fill="currentColor" />
          </Button>
          <Button
            variant="default"
            size="icon-lg"
            disabled={!isPlaying && !isPaused && !isPreparingToRecord}
            onClick={handleStop}
            title={`Stop (${shortcuts.play})`}
            aria-label="Stop"
          >
            <Square size={14} fill="currentColor" />
          </Button>
          <Button
            variant="primary"
            size="icon-lg"
            active={isPaused}
            disabled={!isPlaying}
            onClick={handlePause}
            title="Pause"
            aria-label="Pause"
          >
            <Pause size={16} fill="currentColor" />
          </Button>
          <Button
            variant="purple"
            size="icon-lg"
            active={loopEnabled}
            onClick={toggleLoop}
            title={`Toggle Loop (${shortcuts.loop})`}
            aria-label={loopEnabled ? "Disable Loop" : "Enable Loop"}
          >
            <Repeat size={16} />
          </Button>
          <div className="w-2" />
          <MetronomeControls compact />
          <PracticeTimerStatus onOpen={() => setShowMetronomeSettings(true)} />
        </div>

        <div className="flex items-center gap-4 text-xs">
          <div className="flex items-end gap-1">
            <TimeSignatureInput
              numerator={timeSignature.numerator}
              denominator={timeSignature.denominator}
              onChange={setTimeSignature}
              showLabel
              size="sm"
            />
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={() => setShowMetronomeSettings(true)}
              title="Metronome Settings"
            >
              <Settings size={14} />
            </Button>
          </div>
          <div className="flex flex-col items-center gap-1">
            <span className="text-neutral-500 text-[9px] uppercase">{learnTempo?"Auto · BPM":"BPM"}</span>
            <div className="flex items-center gap-1">
              <Input
                type="text"
                variant="compact"
                size="xs"
                centerText
                aria-label="Tempo in beats per minute"
                value={tempTempo}
                onChange={(e) => {e.currentTarget.dataset.edited="1";setTempTempo(e.target.value)}}
                onBlur={handleTempoBlur}
                onKeyDown={handleKeyDown}
                className="w-8"
                inputClassName="w-8"
              />
              <Button variant="default" size="xs" onClick={tapTempo} title="Tap Tempo (T)">
                TAP
              </Button>
            </div>
          </div>
        </div>

        <MetronomeSettings
          isOpen={showMetronomeSettings}
          onClose={() => setShowMetronomeSettings(false)}
        />
      </div>
    </>
  );
}
